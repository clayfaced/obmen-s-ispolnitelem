import { Inject, Injectable } from '@nestjs/common';
import type { OperatorTaskCard } from '@obmen/contracts';
import type { Kysely } from 'kysely';
import { appendAudit } from '../audit/audit-log.js';
import { QUEUE_RECORD_RESOLVED_SUMMARIES, retryNowSummary } from '../audit/exchange-texts.js';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { AuditAction, DB, Json } from '../db/schema.generated.js';
import { ApiError } from '../http/api-error.js';
import {
  applyOperatorAction,
  type OperatorAction,
  type QueueRecordKind,
  type TaskRules,
} from '../rules/index.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';
import { OperatorTaskCardService } from './operator-task-card.service.js';
import { lockOpenRecord, markRecordResolved } from './queue-record-resolution.js';
import { TASK_RULES_COLUMNS, taskRulesFromRow } from './task-row.js';
import { type LockedTask, versionAfter, writeDecision } from './write-decision.js';

/** Задание под блокировкой, над которым действует оператор. */
export interface ActionTarget {
  task: LockedTask;
  rules: TaskRules;
  /** Попытка или запрос состояния идёт прямо сейчас: аренда фонового процесса действует. */
  exchangeInProgress: boolean;
}

/** Запись журнала действий о самом действии оператора: вид, суть, причина или комментарий. */
export interface ActionRecord {
  action: AuditAction;
  summary: string;
  reason?: string | null;
  details?: Json | null;
  /** Запись очереди, над которой действие: объект записи журнала — она, а не задание. */
  queueRecordId?: string;
}

/**
 * Что действие над записью очереди задания делает в той же транзакции, под блокировкой задания:
 * `check` — после проверки версии и до ядра правил (отказ бросает `ApiError`), `apply` — после
 * решения ядра.
 */
export interface RecordEffect {
  check(trx: Kysely<DB>): Promise<void>;
  apply(trx: Kysely<DB>, now: Date): Promise<void>;
}

/** Запись очереди на задании, которую разбирает оператор. */
export interface TaskQueueRecord {
  id: string;
  kind: QueueRecordKind;
  taskNumber: number;
  /** Суть записи: «Возможна двойная выплата · документ 104113». */
  summary: string;
}

/** Кто действует и какую версию карточки он видел, когда решал (ADR-0013). */
export interface ActionRequest {
  operatorId: number;
  version: number;
}

/**
 * Действия оператора над заданием. Каждое идёт общим порядком {@link perform}; новое действие —
 * метод, который передаёт ему действие ядра и запись журнала о себе.
 */
@Injectable()
export class OperatorTaskActionsService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly cards: OperatorTaskCardService,
  ) {}

  /**
   * «Считать выполненным» (ADR-0008): «Закрыто без подтверждения», автоповторов нет, запросы
   * состояния идут до окончательного ответа. Запись журнала — событие закрытия с причиной: его
   * пишет решение ядра, вместе с ним — кто закрыл (`writeDecision`).
   */
  considerDone(number: number, request: ActionRequest, reason: string): Promise<OperatorTaskCard> {
    return this.perform(number, request, { kind: 'consider_done', reason }, () => null);
  }

  /**
   * «Возобновить доставку» (ADR-0016): отметка о закрытии снята, пороги очереди — от
   * возобновления. Без квитанции сразу уходит попытка, с квитанцией — запрос состояния.
   * Запись журнала пишет решение ядра.
   */
  resume(number: number, request: ActionRequest): Promise<OperatorTaskCard> {
    return this.perform(number, request, { kind: 'resume' }, () => null);
  }

  /**
   * «Повторить сейчас» (ADR-0007, ADR-0020): срок следующего действия — сейчас, пауза сброшена,
   * остановка по ошибке формата снята. Попытку отправит фоновый процесс с новым идентификатором
   * и тем же ключом операции; если попытка уже в пути, следующая уйдёт после её исхода.
   */
  retryNow(number: number, request: ActionRequest): Promise<OperatorTaskCard> {
    return this.perform(number, request, { kind: 'retry_now' }, (target) => ({
      action: 'retry_now',
      summary: retryNowSummary(target.exchangeInProgress),
    }));
  }

  /**
   * «Отметить разобранным» запись очереди на задании (ADR-0014, ADR-0016) с комментарием: запись
   * уходит из очереди, статус задания не меняется, версия карточки меняется (записи очереди —
   * то, на чём оператор основывает решение). Запись журнала — об объекте «запись очереди».
   */
  resolveRecord(
    record: TaskQueueRecord,
    request: ActionRequest,
    comment: string,
  ): Promise<OperatorTaskCard> {
    return this.perform(
      record.taskNumber,
      request,
      { kind: 'resolve' },
      () => ({
        action: 'resolved',
        summary: QUEUE_RECORD_RESOLVED_SUMMARIES[record.kind],
        reason: comment,
        queueRecordId: record.id,
        details: { queueRecordId: record.id, kind: record.kind, recordSummary: record.summary },
      }),
      {
        check: (trx) => lockOpenRecord(trx, record.id),
        apply: (trx, now) =>
          markRecordResolved(trx, record.id, { operatorId: request.operatorId, at: now, comment }),
      },
    );
  }

  /**
   * Общий порядок действия оператора над заданием (ADR-0013, ADR-0016), одна транзакция:
   *
   * 1. задание под `FOR UPDATE`; нет — `404`;
   * 2. версия клиента не совпала с версией под блокировкой — `409 task_changed` со свежей
   *    карточкой и изменениями после версии клиента;
   * 3. ядро проверяет и применяет действие; недопустимо — `422 action_unavailable` с текстом ядра.
   *    Действие над записью очереди (`effect`) сначала проверяет запись, после решения — меняет её;
   * 4. запись журнала действий от оператора (`record`, с версией после действия) и решение ядра.
   *    `record` возвращает `null`, если запись о действии уже пишет само решение — событием
   *    хронологии инициатора с оператором как автором (закрытие, возобновление).
   *
   * Ответ — новая карточка.
   */
  private async perform(
    number: number,
    { operatorId, version }: ActionRequest,
    action: OperatorAction,
    record: (target: ActionTarget) => ActionRecord | null,
    effect?: RecordEffect,
  ): Promise<OperatorTaskCard> {
    const now = new Date();
    const changed = await this.db.transaction().execute(async (trx) => {
      const target = await this.lock(trx, number, now);
      if (target.task.version !== version) return true;
      await effect?.check(trx);

      const result = applyOperatorAction(target.rules, action, {
        now,
        thresholds: this.settings.thresholds,
        hasOpenQueueRecords: await this.hasOpenQueueRecords(trx, number),
      });
      if (!result.ok) throw new ApiError(422, 'action_unavailable', result.reason);
      await effect?.apply(trx, now);

      const entry = record(target);
      if (entry !== null) {
        await appendAudit(trx, {
          ...entry,
          at: now,
          actorId: operatorId,
          object: entry.queueRecordId === undefined ? 'task' : 'queue_record',
          taskNumber: number,
          taskVersion: versionAfter(target.task, result.decision),
        });
      }
      await writeDecision(trx, target.task, result.decision, { now, actorId: operatorId });
      return false;
    });
    // Свежая карточка читается после транзакции: блокировка уже снята.
    if (changed) throw await this.cards.taskChanged(number, version);
    return this.cards.card(number);
  }

  private async lock(trx: Kysely<DB>, number: number, now: Date): Promise<ActionTarget> {
    const row = await trx
      .selectFrom('tasks')
      .select([...TASK_RULES_COLUMNS, 'number', 'operation_key', 'version', 'lease_expires_at'])
      .where('number', '=', number)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) throw ApiError.notFound('Задание не найдено');
    return {
      task: { number: row.number, operationKey: row.operation_key, version: row.version },
      rules: taskRulesFromRow(row),
      exchangeInProgress:
        row.lease_expires_at !== null && row.lease_expires_at.getTime() > now.getTime(),
    };
  }

  private async hasOpenQueueRecords(trx: Kysely<DB>, number: number): Promise<boolean> {
    const open = await trx
      .selectFrom('queue_records')
      .select('id')
      .where('task_number', '=', number)
      .where('resolved_at', 'is', null)
      .limit(1)
      .executeTakeFirst();
    return open !== undefined;
  }
}
