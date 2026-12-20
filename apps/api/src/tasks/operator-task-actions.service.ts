import { Inject, Injectable, Logger } from '@nestjs/common';
import type { OperatorTaskCard, QueryStateResult } from '@obmen/contracts';
import type { Kysely } from 'kysely';
import { appendAudit } from '../audit/audit-log.js';
import {
  queueRecordResolvedEntry,
  queryStateResultText,
  retryNowSummary,
  STATUS_QUERY_OUTCOME_LABELS,
} from '../audit/exchange-texts.js';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { AuditAction, DB, Json } from '../db/schema.generated.js';
import { ExecutorClient, logExchangeOutcome } from '../exchange/executor-client.js';
import { recordStatusQuery } from '../exchange/status-query-outcome.js';
import { ApiError } from '../http/api-error.js';
import {
  applyOperatorAction,
  checkOperatorAction,
  type OperatorAction,
  type OperatorActionKind,
  type QueueRecordKind,
  type TaskRules,
} from '../rules/index.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';
import { OperatorTaskCardService } from './operator-task-card.service.js';
import { lockOpenRecord, markRecordResolved } from './queue-record-resolution.js';
import { TASK_RULES_COLUMNS, taskRulesFromRow } from '../task-store/task-row.js';
import { type LockedTask, versionAfter, writeDecision } from '../task-store/write-decision.js';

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
  /** Запуск сверки, который нашёл расхождение, если действие — его разбор. */
  reconciliationRunId?: string | null;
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
  /** Запуск сверки, который поставил запись; у записей не от сверки — `null`. */
  reconciliationRunId: string | null;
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
  private readonly logger = new Logger('Действия оператора');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly cards: OperatorTaskCardService,
    private readonly executor: ExecutorClient,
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
        ...queueRecordResolvedEntry(record, comment),
        queueRecordId: record.id,
        reconciliationRunId: record.reconciliationRunId,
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
    await this.atVersion(number, version, now, async (trx, target) => {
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
    });
    return this.cards.card(number);
  }

  /**
   * «Запросить состояние» (ADR-0009, ADR-0016): исполнитель отвечает прямо в запросе, найденные
   * сведения применяются по общим правилам. Вызов исполнителя не идёт под блокировкой
   * (ADR-0020), поэтому общий порядок разделён на три шага:
   *
   * 1. проверки {@link perform} — 404, 409, 422 — короткой транзакцией, задание не меняется;
   * 2. вызов исполнителя вне транзакции с таймаутом клиента (10 с);
   * 3. ответ записывается короткой транзакцией под `FOR UPDATE`, как ответ на автоматический
   *    запрос, но с оператором как автором и без сдвига расписания. Версию здесь не сверяют:
   *    оператор не решает за исполнителя, сведения применяются, что бы ни случилось за время
   *    вызова.
   *
   * Аренду фонового процесса запрос не трогает: одновременный автоматический запрос запишет свой
   * исход, а одинаковые сведения того из двух, кто записывает вторым, — точный повтор (ADR-0006).
   * Ответ — новая карточка и итог запроса.
   */
  async queryState(number: number, request: ActionRequest): Promise<QueryStateResult> {
    const { operationKey } = await this.check(number, request, 'query_state');

    const startedAt = new Date();
    const reply = await this.executor.queryState(operationKey);
    const now = new Date();
    const recorded = await this.db.transaction().execute(async (trx) => {
      const target = await this.lock(trx, number, now);
      return recordStatusQuery(
        trx,
        target,
        { operatorId: request.operatorId, startedAt, reply },
        { now, thresholds: this.settings.thresholds },
      );
    });

    logExchangeOutcome(
      this.logger,
      reply,
      {
        taskNumber: number,
        operationKey,
        operatorId: request.operatorId,
        statusQueryId: recorded.statusQueryId,
        outcome: recorded.outcome,
        verdict: recorded.received?.verdict ?? null,
        httpStatus: reply.httpStatus,
        detail: reply.detail,
        durationMs: now.getTime() - startedAt.getTime(),
      },
      `Запрос состояния оператора: ${STATUS_QUERY_OUTCOME_LABELS[recorded.outcome]}`,
    );
    return {
      card: await this.cards.card(number),
      query: {
        outcome: recorded.outcome,
        text: queryStateResultText(recorded.outcome, recorded.received),
      },
    };
  }

  /**
   * Проверки общего порядка без изменения задания — для действия, которое потом зовёт
   * исполнителя: задание под `FOR UPDATE` (нет — `404`), версия (`409 task_changed`),
   * доступность по ядру (`422 action_unavailable`). Возвращает задание, как оно было под
   * блокировкой.
   */
  private async check(
    number: number,
    { version }: ActionRequest,
    action: OperatorActionKind,
  ): Promise<LockedTask> {
    return this.atVersion(number, version, new Date(), async (trx, target) => {
      const availability = checkOperatorAction(target.rules, action, {
        hasOpenQueueRecords: await this.hasOpenQueueRecords(trx, number),
      });
      if (!availability.available) {
        throw new ApiError(422, 'action_unavailable', availability.reason);
      }
      return target.task;
    });
  }

  /**
   * Общие шаги {@link perform} и {@link check}: задание под `FOR UPDATE` (нет — `404`), версия
   * клиента (не совпала — `409 task_changed`), затем `work` в той же транзакции.
   */
  private async atVersion<T>(
    number: number,
    version: number,
    now: Date,
    work: (trx: Kysely<DB>, target: ActionTarget) => Promise<T>,
  ): Promise<T> {
    const outcome = await this.db.transaction().execute(async (trx) => {
      const target = await this.lock(trx, number, now);
      if (target.task.version !== version) return { changed: true as const };
      return { changed: false as const, value: await work(trx, target) };
    });
    // Свежая карточка читается после транзакции: блокировка уже снята.
    if (outcome.changed) throw await this.cards.taskChanged(number, version);
    return outcome.value;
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
