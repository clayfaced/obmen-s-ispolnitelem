import { randomUUIDv7 } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { appendAudit } from '../audit/audit-log.js';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { AttemptOutcome as AttemptOutcomeColumn, DB } from '../db/schema.generated.js';
import {
  applyAttemptOutcome,
  applyStatusQueryOutcome,
  type AttemptOutcome,
  type AttemptTrigger,
  dropNextAction,
  dueAction,
  type RuleContext,
  startAttempt,
  type StatusQueryOutcome,
  type StatusQueryRecordedOutcome,
  VERDICT_LABELS,
} from '../rules/index.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';
import { TASK_RULES_COLUMNS, taskRulesFromRow, type TaskRulesRow } from '../tasks/task-row.js';
import { type LockedTask, versionAfter, writeDecision } from '../tasks/write-decision.js';
import { type AttemptRequest, ExecutorClient, type ExecutorReply } from './executor-client.js';
import { receivedInfo, saveInfo } from './executor-info.js';

/** Исход попытки в журнале обмена (ADR-0020). */
export const ATTEMPT_OUTCOME_LABELS: Record<AttemptOutcomeColumn, string> = {
  sending: 'отправляется',
  receipt: 'квитанция',
  rejected: 'отказ',
  format_error: 'ошибка формата',
  attempt_expired: 'попытка просрочена',
  temporary_failure: 'временный сбой',
  unparsed: 'ответ не разобран',
  unknown: 'исход неизвестен',
};

/** Исход запроса состояния в журнале обмена. */
export const STATUS_QUERY_OUTCOME_LABELS: Record<StatusQueryRecordedOutcome, string> = {
  info_received: 'сведения получены',
  not_found: '«такой операции нет»',
  not_found_final: 'окончательное «такой операции нет»',
  temporary_failure: 'временный сбой',
  unparsed: 'ответ не разобран',
};

interface ExchangeBase {
  taskNumber: number;
  operationKey: string;
  /** Срок аренды, поставленный при захвате: шаг 3 сверяет его, чтобы не писать за другой процесс. */
  lease: Date;
  startedAt: Date;
}

/** Попытка, захваченная на шаге 1: записана с исходом «отправляется». */
export interface AttemptExchange extends ExchangeBase {
  kind: 'attempt';
  attemptId: string;
  attemptNumber: number;
  trigger: AttemptTrigger;
  request: AttemptRequest;
}

/** Запрос состояния, захваченный на шаге 1. */
export interface StatusQueryExchange extends ExchangeBase {
  kind: 'status_query';
}

/** Обмен с исполнителем по одному заданию: попытка или запрос состояния. */
export type Exchange = AttemptExchange | StatusQueryExchange;

/** Строка задания, взятая на шаге 1: снимок для ядра и содержание выплаты. */
type CapturedRow = TaskRulesRow & {
  amount_kopecks: string;
  purpose: string;
  recipient_code: string;
  recipient_name: string;
};

/** Кому и что писать в лог про обмен: номер задания, ключ операции, идентификатор попытки. */
type LogFields = Record<string, unknown>;

/**
 * Доставка задания исполнителю (ADR-0020): попытка и запрос состояния в три шага.
 *
 * 1. {@link capture} — короткая транзакция: задания, срок которых наступил и у которых нет
 *    действующей аренды (`FOR UPDATE SKIP LOCKED`, по возрастанию срока), получают аренду;
 *    попытка записывается с исходом «отправляется» и сроком действия.
 * 2. {@link run} — HTTP вне транзакции.
 * 3. {@link run} — короткая транзакция: задание перечитывается под `FOR UPDATE`, исход
 *    применяется по правилам ядра, пишутся журнал обмена и журнал действий, аренда снимается.
 */
@Injectable()
export class DeliveryService {
  private readonly logger = new Logger('Обмен');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly executor: ExecutorClient,
  ) {}

  /** Шаг 1: берёт до `limit` заданий, срок которых наступил, и ставит им аренду. */
  async capture(limit: number): Promise<Exchange[]> {
    const now = new Date();
    const ctx = this.ruleContext(now);
    const lease = new Date(now.getTime() + this.settings.worker.leaseSeconds * 1000);

    const exchanges = await this.db.transaction().execute(async (trx) => {
      await this.releaseAbandoned(trx, now);

      const rows = await trx
        .selectFrom('tasks')
        .innerJoin('recipients', 'recipients.id', 'tasks.recipient_id')
        .select([
          ...TASK_RULES_COLUMNS.map((column) => `tasks.${column}` as const),
          'tasks.number',
          'tasks.operation_key',
          'tasks.version',
          'tasks.amount_kopecks',
          'tasks.purpose',
          'recipients.code as recipient_code',
          'recipients.name as recipient_name',
        ])
        .where('tasks.next_action_at', '<=', now)
        .where((eb) =>
          eb.or([
            eb('tasks.lease_expires_at', 'is', null),
            eb('tasks.lease_expires_at', '<=', now),
          ]),
        )
        .orderBy('tasks.next_action_at')
        .limit(limit)
        .forUpdate('tasks')
        .skipLocked()
        .execute();

      const captured: Exchange[] = [];
      for (const row of rows) {
        const task: LockedTask = {
          number: row.number,
          operationKey: row.operation_key,
          version: row.version,
        };
        await this.markAbandonedAttempts(trx, task, now);

        const rules = taskRulesFromRow(row);
        const action = dueAction(rules);
        if (action === 'attempt') {
          captured.push(await this.captureAttempt(trx, row, task, ctx, lease));
        } else if (action === 'status_query') {
          await trx
            .updateTable('tasks')
            .set({ lease_expires_at: lease })
            .where('number', '=', task.number)
            .execute();
          captured.push({
            kind: 'status_query',
            taskNumber: task.number,
            operationKey: task.operationKey,
            lease,
            startedAt: now,
          });
        } else {
          await writeDecision(trx, task, dropNextAction(rules, ctx), { now, actorId: null });
          this.logger.warn(
            { taskNumber: task.number, operationKey: task.operationKey },
            'Срок следующего действия снят: по техническому состоянию действий нет',
          );
        }
      }
      return captured;
    });

    for (const exchange of exchanges) {
      this.logger.debug(exchangeFields(exchange), 'Обмен начат');
    }
    return exchanges;
  }

  /** Шаг 1 попытки: номер, новый идентификатор и срок действия записываются до отправки. */
  private async captureAttempt(
    trx: Kysely<DB>,
    row: CapturedRow,
    task: LockedTask,
    ctx: RuleContext,
    lease: Date,
  ): Promise<AttemptExchange> {
    const start = startAttempt(taskRulesFromRow(row), ctx);
    const last = await trx
      .selectFrom('attempts')
      .select((eb) => eb.fn.max<number | null>('attempt_number').as('number'))
      .where('task_number', '=', task.number)
      .executeTakeFirst();
    const attemptNumber = (last?.number ?? 0) + 1;
    const attemptId = randomUUIDv7();
    await trx
      .insertInto('attempts')
      .values({
        id: attemptId,
        task_number: task.number,
        attempt_number: attemptNumber,
        trigger: start.trigger,
        started_at: ctx.now,
        expires_at: start.expiresAt,
      })
      .execute();
    await writeDecision(trx, task, start, {
      now: ctx.now,
      actorId: null,
      extra: { lease_expires_at: lease },
    });
    return {
      kind: 'attempt',
      taskNumber: task.number,
      operationKey: task.operationKey,
      lease,
      startedAt: ctx.now,
      attemptId,
      attemptNumber,
      trigger: start.trigger,
      request: {
        attemptId,
        attemptNumber,
        expiresAt: start.expiresAt,
        payout: {
          recipient: { code: row.recipient_code, name: row.recipient_name },
          amountKopecks: Number(row.amount_kopecks),
          purpose: row.purpose,
        },
      },
    };
  }

  /** Шаги 2 и 3: HTTP вне транзакции, затем запись исхода под блокировкой задания. */
  async run(exchange: Exchange): Promise<void> {
    if (exchange.kind === 'attempt') {
      const reply = await this.executor.submitAttempt(exchange.operationKey, exchange.request);
      await this.finishAttempt(exchange, reply);
    } else {
      const reply = await this.executor.queryState(exchange.operationKey);
      await this.finishStatusQuery(exchange, reply);
    }
  }

  private async finishAttempt(
    exchange: AttemptExchange,
    reply: ExecutorReply<AttemptOutcome>,
  ): Promise<void> {
    const now = new Date();
    const { outcome } = reply;
    const info = 'info' in outcome ? outcome.info : null;

    const verdict = await this.db.transaction().execute(async (trx) => {
      const locked = await this.lockTask(trx, exchange, now);
      if (locked === null) return undefined;
      const { task, rules } = locked;

      const received = info === null ? [] : await receivedInfo(trx, task.number, info.seq);
      const decision = applyAttemptOutcome(rules, { outcome, received }, this.ruleContext(now));

      await trx
        .updateTable('attempts')
        .set({ outcome: outcome.kind, outcome_at: now, failure_detail: reply.detail })
        .where('id', '=', exchange.attemptId)
        .execute();
      if (info !== null && decision.verdict !== null) {
        await saveInfo(trx, {
          taskNumber: task.number,
          origin: { source: 'attempt', attemptId: exchange.attemptId },
          info,
          raw: reply.rawInfo,
          receivedAt: now,
          verdict: decision.verdict,
        });
      }
      if (reply.unparsedBody !== null) {
        await trx
          .insertInto('executor_messages')
          .values({
            source: 'attempt_response',
            received_at: now,
            body: reply.unparsedBody,
            operation_key: task.operationKey,
            task_number: task.number,
            parse_result: 'unparsed',
            attempt_id: exchange.attemptId,
          })
          .execute();
      }

      await appendAudit(trx, {
        at: now,
        actorId: null,
        action: 'attempt',
        object: 'task',
        taskNumber: task.number,
        taskVersion: versionAfter(task, decision),
        summary:
          `Попытка № ${exchange.attemptNumber}: ${ATTEMPT_OUTCOME_LABELS[outcome.kind]}` +
          (decision.verdict === null ? '' : ` — ${VERDICT_LABELS[decision.verdict]}`),
        details: {
          attemptId: exchange.attemptId,
          attemptNumber: exchange.attemptNumber,
          trigger: exchange.trigger,
          outcome: outcome.kind,
          verdict: decision.verdict,
          httpStatus: reply.httpStatus,
          detail: reply.detail,
        },
      });
      await writeDecision(trx, task, decision, {
        now,
        actorId: null,
        extra: { lease_expires_at: null },
      });
      return decision.verdict;
    });

    if (verdict === undefined) return;
    this.logOutcome(
      reply,
      {
        ...exchangeFields(exchange),
        outcome: outcome.kind,
        verdict,
        httpStatus: reply.httpStatus,
        detail: reply.detail,
        durationMs: now.getTime() - exchange.startedAt.getTime(),
      },
      `Попытка: ${ATTEMPT_OUTCOME_LABELS[outcome.kind]}`,
    );
  }

  private async finishStatusQuery(
    exchange: StatusQueryExchange,
    reply: ExecutorReply<StatusQueryOutcome>,
  ): Promise<void> {
    const now = new Date();
    const { outcome } = reply;
    const info = outcome.kind === 'info_received' ? outcome.info : null;

    const finished = await this.db.transaction().execute(async (trx) => {
      const locked = await this.lockTask(trx, exchange, now);
      if (locked === null) return undefined;
      const { task, rules } = locked;

      const received = info === null ? [] : await receivedInfo(trx, task.number, info.seq);
      const decision = applyStatusQueryOutcome(
        rules,
        { outcome, received, initiatedBy: 'system' },
        this.ruleContext(now),
      );

      const query = await trx
        .insertInto('status_queries')
        .values({
          task_number: task.number,
          initiated_by: 'system',
          started_at: exchange.startedAt,
          finished_at: now,
          outcome: decision.recordedOutcome,
          failure_detail: reply.detail,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      if (info !== null && decision.verdict !== null) {
        await saveInfo(trx, {
          taskNumber: task.number,
          origin: { source: 'status_query', statusQueryId: query.id },
          info,
          raw: reply.rawInfo,
          receivedAt: now,
          verdict: decision.verdict,
        });
      }
      if (reply.unparsedBody !== null) {
        await trx
          .insertInto('executor_messages')
          .values({
            source: 'status_query_response',
            received_at: now,
            body: reply.unparsedBody,
            operation_key: task.operationKey,
            task_number: task.number,
            parse_result: 'unparsed',
            status_query_id: query.id,
          })
          .execute();
      }

      await appendAudit(trx, {
        at: now,
        actorId: null,
        action: 'status_query',
        object: 'task',
        taskNumber: task.number,
        taskVersion: versionAfter(task, decision),
        summary:
          `Запрос состояния: ${STATUS_QUERY_OUTCOME_LABELS[decision.recordedOutcome]}` +
          (decision.verdict === null ? '' : ` — ${VERDICT_LABELS[decision.verdict]}`),
        details: {
          statusQueryId: query.id,
          outcome: decision.recordedOutcome,
          verdict: decision.verdict,
          httpStatus: reply.httpStatus,
          detail: reply.detail,
        },
      });
      await writeDecision(trx, task, decision, {
        now,
        actorId: null,
        extra: { lease_expires_at: null },
      });
      return {
        statusQueryId: query.id,
        outcome: decision.recordedOutcome,
        verdict: decision.verdict,
      };
    });

    if (finished === undefined) return;
    this.logOutcome(
      reply,
      {
        ...exchangeFields(exchange),
        ...finished,
        httpStatus: reply.httpStatus,
        detail: reply.detail,
        durationMs: now.getTime() - exchange.startedAt.getTime(),
      },
      `Запрос состояния: ${STATUS_QUERY_OUTCOME_LABELS[finished.outcome]}`,
    );
  }

  /**
   * Шаг 3 начинается с блокировки задания. Если аренда уже не наша (её истёкшую взял другой
   * процесс и пометил попытку «исход неизвестен»), исход не записывается: задание ведёт другой.
   */
  private async lockTask(trx: Kysely<DB>, exchange: Exchange, now: Date) {
    const row = await trx
      .selectFrom('tasks')
      .select([...TASK_RULES_COLUMNS, 'number', 'operation_key', 'version', 'lease_expires_at'])
      .where('number', '=', exchange.taskNumber)
      .forUpdate()
      .executeTakeFirstOrThrow();
    if (row.lease_expires_at?.getTime() !== exchange.lease.getTime()) {
      this.logger.warn(
        { ...exchangeFields(exchange), leaseExpiredAt: exchange.lease, now },
        'Аренда потеряна: задание взял другой процесс, исход не записан',
      );
      return null;
    }
    const task: LockedTask = {
      number: row.number,
      operationKey: row.operation_key,
      version: row.version,
    };
    return { task, rules: taskRulesFromRow(row) };
  }

  /**
   * Обмены, брошенные после SIGKILL, у заданий, срок которых не наступил: например, итог пришёл
   * сообщением, пока попытка была в пути, и срок снят. Захват такие задания не выберет, поэтому
   * их попытки получают «исход неизвестен» здесь, как только истекла аренда (ADR-0020).
   * Брошенные обмены заданий, срок которых наступил, помечает сам захват.
   */
  private async releaseAbandoned(trx: Kysely<DB>, now: Date): Promise<void> {
    const rows = await trx
      .selectFrom('tasks')
      .select(['number', 'operation_key', 'version'])
      .where('lease_expires_at', '<=', now)
      .where((eb) => eb.or([eb('next_action_at', 'is', null), eb('next_action_at', '>', now)]))
      .forUpdate()
      .skipLocked()
      .execute();
    for (const row of rows) {
      const task: LockedTask = {
        number: row.number,
        operationKey: row.operation_key,
        version: row.version,
      };
      await this.markAbandonedAttempts(trx, task, now);
      await trx
        .updateTable('tasks')
        .set({ lease_expires_at: null })
        .where('number', '=', task.number)
        .execute();
    }
  }

  /** Попытки, которые остались «отправляется» после истёкшей аренды, — «исход неизвестен». */
  private async markAbandonedAttempts(trx: Kysely<DB>, task: LockedTask, now: Date) {
    const abandoned = await trx
      .updateTable('attempts')
      .set({
        outcome: 'unknown',
        outcome_at: now,
        failure_detail: 'Аренда истекла, а исход не записан: фоновый процесс не завершил обмен',
      })
      .where('task_number', '=', task.number)
      .where('outcome', '=', 'sending')
      .returning(['id', 'attempt_number'])
      .execute();
    for (const attempt of abandoned) {
      await appendAudit(trx, {
        at: now,
        actorId: null,
        action: 'attempt',
        object: 'task',
        taskNumber: task.number,
        taskVersion: task.version,
        summary: `Попытка № ${attempt.attempt_number}: ${ATTEMPT_OUTCOME_LABELS.unknown}`,
        details: {
          attemptId: attempt.id,
          attemptNumber: attempt.attempt_number,
          outcome: 'unknown',
        },
      });
      this.logger.warn(
        {
          taskNumber: task.number,
          operationKey: task.operationKey,
          attemptId: attempt.id,
          attemptNumber: attempt.attempt_number,
          outcome: 'unknown',
        },
        `Попытка: ${ATTEMPT_OUTCOME_LABELS.unknown}`,
      );
    }
  }

  private ruleContext(now: Date): RuleContext {
    return { now, thresholds: this.settings.thresholds };
  }

  /** Сбой связи и непонятный ответ — warn; ответ, которого нет в контракте, — error. */
  private logOutcome(reply: ExecutorReply<{ kind: string }>, fields: LogFields, message: string) {
    if (reply.misconfigured) {
      this.logger.error(fields, `${message}: ответ не по контракту, проверьте настройки обмена`);
    } else if (reply.detail !== null) {
      this.logger.warn(fields, message);
    } else {
      this.logger.log(fields, message);
    }
  }
}

function exchangeFields(exchange: Exchange): LogFields {
  const common = { taskNumber: exchange.taskNumber, operationKey: exchange.operationKey };
  return exchange.kind === 'attempt'
    ? {
        ...common,
        attemptId: exchange.attemptId,
        attemptNumber: exchange.attemptNumber,
        trigger: exchange.trigger,
      }
    : common;
}
