import type { Logger } from '@nestjs/common';
import type { Kysely, Updateable } from 'kysely';
import { appendAudit } from '../audit/audit-log.js';
import { statusQuerySummary } from '../audit/exchange-texts.js';
import type { DB, Tasks } from '../db/schema.generated.js';
import {
  applyStatusQueryOutcome,
  type ExecutorInfo,
  type RuleContext,
  type StatusQueryOutcome,
  type StatusQueryRecordedOutcome,
  type TaskRules,
  type Verdict,
} from '../rules/index.js';
import { type LockedTask, versionAfter, writeDecision } from '../tasks/write-decision.js';
import type { ExecutorReply } from './executor-client.js';
import { receivedInfo, saveInfo } from './executor-info.js';

/** Запрос состояния, исход которого записывается: кто и когда спросил, что ответил исполнитель. */
export interface StatusQueryRun {
  /** Оператор, который запросил состояние; `null` — Система (фоновый процесс). */
  operatorId: number | null;
  startedAt: Date;
  reply: ExecutorReply<StatusQueryOutcome>;
}

/** Что записано: для ответа оператору и лога. */
export interface RecordedStatusQuery {
  statusQueryId: string;
  outcome: StatusQueryRecordedOutcome;
  /** Сведения из ответа с вердиктом ядра; `null` — сведений в ответе нет. */
  received: { info: ExecutorInfo; verdict: Verdict } | null;
}

/**
 * Запись исхода запроса состояния (шаг 3, ADR-0020) — одна для фонового процесса и оператора.
 * Задание уже заблокировано в `trx` (`FOR UPDATE`). Ответ применяется по общим правилам ядра
 * (ADR-0016): точный повтор сведений распознаётся по уже полученным. В той же транзакции пишутся
 * запрос, сведения с вердиктом, неразобранный ответ, запись журнала действий от автора запроса
 * (ADR-0014) и решение ядра. События хронологии инициатора, которые вызвали сведения, пишутся
 * от Системы: это факт исполнителя, а не действие оператора.
 *
 * Запрос оператора расписание не двигает. `extra` — поля задания, которые ведёт вызывающий:
 * фоновый процесс снимает свою аренду.
 */
export async function recordStatusQuery(
  trx: Kysely<DB>,
  locked: { task: LockedTask; rules: TaskRules },
  run: StatusQueryRun,
  ctx: RuleContext,
  extra?: Updateable<Tasks>,
): Promise<RecordedStatusQuery> {
  const { task, rules } = locked;
  const { reply, operatorId } = run;
  const { outcome } = reply;
  const initiatedBy = operatorId === null ? 'system' : 'operator';
  const info = outcome.kind === 'info_received' ? outcome.info : null;

  const received = info === null ? [] : await receivedInfo(trx, task.number, info.seq);
  const decision = applyStatusQueryOutcome(rules, { outcome, received, initiatedBy }, ctx);

  const query = await trx
    .insertInto('status_queries')
    .values({
      task_number: task.number,
      initiated_by: initiatedBy,
      actor_id: operatorId,
      started_at: run.startedAt,
      finished_at: ctx.now,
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
      receivedAt: ctx.now,
      verdict: decision.verdict,
    });
  }
  if (reply.unparsedBody !== null) {
    await trx
      .insertInto('executor_messages')
      .values({
        source: 'status_query_response',
        received_at: ctx.now,
        body: reply.unparsedBody,
        operation_key: task.operationKey,
        task_number: task.number,
        parse_result: 'unparsed',
        status_query_id: query.id,
      })
      .execute();
  }

  await appendAudit(trx, {
    at: ctx.now,
    actorId: operatorId,
    action: 'status_query',
    object: 'task',
    taskNumber: task.number,
    taskVersion: versionAfter(task, decision),
    summary: statusQuerySummary(decision.recordedOutcome, decision.verdict),
    details: {
      statusQueryId: query.id,
      outcome: decision.recordedOutcome,
      verdict: decision.verdict,
      httpStatus: reply.httpStatus,
      detail: reply.detail,
    },
  });
  await writeDecision(trx, task, decision, { now: ctx.now, actorId: null, extra });

  return {
    statusQueryId: query.id,
    outcome: decision.recordedOutcome,
    received:
      info !== null && decision.verdict !== null ? { info, verdict: decision.verdict } : null,
  };
}

/** Сбой связи и непонятный ответ — warn; ответ, которого нет в контракте, — error. */
export function logExchangeOutcome(
  logger: Logger,
  reply: ExecutorReply<{ kind: string }>,
  fields: Record<string, unknown>,
  message: string,
): void {
  if (reply.misconfigured) {
    logger.error(fields, `${message}: ответ не по контракту, проверьте настройки обмена`);
  } else if (reply.detail !== null) {
    logger.warn(fields, message);
  } else {
    logger.log(fields, message);
  }
}
