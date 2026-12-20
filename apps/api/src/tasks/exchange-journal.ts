import type { JournalEntry, RawJson } from '@obmen/contracts';
import type { Kysely } from 'kysely';
import type { AuditAction, DB } from '../db/schema.generated.js';
import {
  ATTEMPT_OUTCOME_LABELS,
  ATTEMPT_TRIGGER_LABELS,
  INFO_KIND_LABELS,
  STATUS_QUERY_OUTCOME_LABELS,
  UNPARSED_LABELS,
} from '../audit/exchange-texts.js';
import { INFO_SOURCE_LABELS, VERDICT_LABELS } from '../rules/index.js';
import { RUN_REF_COLUMNS, runRefOf } from './reconciliation-run-ref.js';
import { timelineText } from '../audit/timeline-text.js';

type ActionJournalEntry = Extract<JournalEntry, { type: 'action' }>;

/**
 * Записи журнала действий о попытке, запросе состояния и входящем сообщении повторяют строки
 * самого обмена: в журнале обмена их показывают строки попыток и запросов, а сообщение —
 * строка сведений (разобранное) или строка сообщения (неразобранное), с полными подробностями.
 */
const SHOWN_AS_EXCHANGE: readonly AuditAction[] = ['attempt', 'status_query', 'message'];

/**
 * Порядок записей с одним временем: обмен, затем полученные с ним сведения, затем то, что
 * Система сделала по этим сведениям (например, «Исполнитель принял задание»).
 */
const SAME_TIME_ORDER: Record<JournalEntry['type'], number> = {
  attempt: 0,
  status_query: 1,
  message: 2,
  info: 3,
  action: 4,
};

/**
 * Журнал обмена задания для карточки оператора (ADR-0014): одна хронология, старые записи
 * первыми, из пяти источников:
 *
 * - попытки — идентификатор, номер, кто запустил, время захвата, срок действия, исход;
 * - запросы состояния — кто запросил, время, исход;
 * - сведения исполнителя — источник, номер сообщения, содержание, вердикт и исходный вид;
 * - сообщения исполнителя по заданию, которые не удалось разобрать, — тело как пришло.
 *   Неразобранный ответ на попытку или запрос показан в строке этой попытки или запроса;
 * - журнал действий — люди и Система, кроме записей о попытках, запросах и сообщениях (см. выше).
 *
 * Читать в той же транзакции, что и строку задания: тогда журнал согласован с карточкой.
 */
export async function loadExchangeJournal(
  db: Kysely<DB>,
  taskNumber: number,
): Promise<JournalEntry[]> {
  const attempts = await db
    .selectFrom('attempts')
    .selectAll()
    .where('task_number', '=', taskNumber)
    .orderBy('attempt_number')
    .execute();
  const queries = await db
    .selectFrom('status_queries as q')
    .leftJoin('users as u', 'u.id', 'q.actor_id')
    .select([
      'q.id',
      'q.initiated_by',
      'q.started_at',
      'q.finished_at',
      'q.outcome',
      'q.failure_detail',
      'u.id as actor_id',
      'u.display_name as actor_name',
    ])
    .where('q.task_number', '=', taskNumber)
    .orderBy('q.started_at')
    .orderBy('q.id')
    .execute();
  const infos = await db
    .selectFrom('executor_info as i')
    .leftJoin('reconciliation_runs as run', 'run.id', 'i.reconciliation_run_id')
    .leftJoin('users as starter', 'starter.id', 'run.started_by')
    .selectAll('i')
    .select([...RUN_REF_COLUMNS])
    .where('i.task_number', '=', taskNumber)
    .orderBy('i.received_at')
    .orderBy('i.id')
    .execute();
  const unparsed = await db
    .selectFrom('executor_messages as m')
    .leftJoin('users as u', 'u.id', 'm.resolved_by')
    .select([
      'm.id',
      'm.source',
      'm.received_at',
      'm.body',
      'm.parse_result',
      'm.attempt_id',
      'm.status_query_id',
      'm.resolved_at',
      'm.resolution_comment',
      'u.id as resolver_id',
      'u.display_name as resolver_name',
    ])
    .where('m.task_number', '=', taskNumber)
    .where('m.parse_result', '<>', 'parsed')
    .orderBy('m.received_at')
    .orderBy('m.id')
    .execute();
  const actions = await auditEntries(db, taskNumber)
    .where('a.action', 'not in', SHOWN_AS_EXCHANGE)
    .orderBy('a.at')
    .orderBy('a.id')
    .execute();

  const attemptResponses = new Map<string, string>();
  const queryResponses = new Map<string, string>();
  const entries: JournalEntry[] = [];

  for (const message of unparsed) {
    if (message.attempt_id !== null) {
      attemptResponses.set(message.attempt_id, message.body);
    } else if (message.status_query_id !== null) {
      queryResponses.set(message.status_query_id, message.body);
    } else if (message.parse_result !== 'parsed') {
      entries.push({
        type: 'message',
        at: message.received_at.toISOString(),
        id: message.id,
        parseResult: message.parse_result,
        parseResultLabel: UNPARSED_LABELS[message.parse_result],
        body: message.body,
        resolution:
          message.resolved_at !== null && message.resolver_id !== null
            ? {
                by: { id: message.resolver_id, name: message.resolver_name ?? '' },
                at: message.resolved_at.toISOString(),
                comment: message.resolution_comment ?? '',
              }
            : null,
      });
    }
  }

  for (const attempt of attempts) {
    entries.push({
      type: 'attempt',
      at: attempt.started_at.toISOString(),
      id: attempt.id,
      attemptNumber: attempt.attempt_number,
      trigger: attempt.trigger,
      triggerLabel: ATTEMPT_TRIGGER_LABELS[attempt.trigger],
      expiresAt: attempt.expires_at.toISOString(),
      outcome: attempt.outcome,
      outcomeLabel: ATTEMPT_OUTCOME_LABELS[attempt.outcome],
      outcomeAt: attempt.outcome_at?.toISOString() ?? null,
      failureDetail: attempt.failure_detail,
      unparsedResponse: attemptResponses.get(attempt.id) ?? null,
    });
  }

  for (const query of queries) {
    entries.push({
      type: 'status_query',
      at: query.started_at.toISOString(),
      id: query.id,
      initiatedBy: query.initiated_by,
      actor: query.actor_id === null ? null : { id: query.actor_id, name: query.actor_name ?? '' },
      finishedAt: query.finished_at.toISOString(),
      outcome: query.outcome,
      outcomeLabel: STATUS_QUERY_OUTCOME_LABELS[query.outcome],
      failureDetail: query.failure_detail,
      unparsedResponse: queryResponses.get(query.id) ?? null,
    });
  }

  for (const info of infos) {
    if (info.kind === 'none') continue;
    entries.push({
      type: 'info',
      at: info.received_at.toISOString(),
      id: info.id,
      source: info.source,
      sourceLabel: INFO_SOURCE_LABELS[info.source],
      attemptId: info.attempt_id,
      statusQueryId: info.status_query_id,
      messageId: info.message_id,
      seq: info.seq,
      kind: info.kind,
      kindLabel: INFO_KIND_LABELS[info.kind],
      result:
        info.kind === 'result' && info.payment_document !== null && info.executed_at !== null
          ? { paymentDocument: info.payment_document, executedAt: info.executed_at.toISOString() }
          : null,
      rejection:
        info.kind === 'rejection'
          ? { code: info.rejection_code ?? '', text: info.rejection_text ?? '' }
          : null,
      verdict: info.verdict,
      verdictLabel: VERDICT_LABELS[info.verdict],
      // jsonb отдаёт разобранный JSON; типы JSON у kysely-codegen и zod записаны по-разному.
      raw: info.raw as RawJson,
      reconciliationRun: runRefOf(info),
    });
  }

  for (const action of actions) entries.push(actionEntry(action));

  // Сортировка устойчива: записи одного вида с одним временем остаются в порядке запроса.
  return entries.sort(
    (a, b) =>
      Date.parse(a.at) - Date.parse(b.at) || SAME_TIME_ORDER[a.type] - SAME_TIME_ORDER[b.type],
  );
}

/** Записи журнала действий задания с автором и запуском сверки, если действие — по её итогам. */
function auditEntries(db: Kysely<DB>, taskNumber: number) {
  return db
    .selectFrom('audit_log as a')
    .leftJoin('users as u', 'u.id', 'a.actor_id')
    .leftJoin('reconciliation_runs as run', 'run.id', 'a.reconciliation_run_id')
    .leftJoin('users as starter', 'starter.id', 'run.started_by')
    .select([
      ...RUN_REF_COLUMNS,
      'a.id',
      'a.at',
      'a.action',
      'a.summary',
      'a.reason',
      'a.details',
      'a.task_version',
      'u.id as actor_id',
      'u.display_name as actor_name',
    ])
    .where('a.task_number', '=', taskNumber);
}

type AuditRow = Awaited<ReturnType<ReturnType<typeof auditEntries>['execute']>>[number];

function actionEntry(row: AuditRow): ActionJournalEntry {
  return {
    type: 'action',
    at: row.at.toISOString(),
    id: row.id,
    action: row.action,
    actor: row.actor_id === null ? null : { id: row.actor_id, name: row.actor_name ?? '' },
    text: timelineText(row.summary, row.details),
    reason: row.reason,
    reconciliationRun: runRefOf(row),
  };
}

/**
 * Что изменилось после версии карточки `version` (ADR-0013): записи журнала действий, которые
 * подняли версию, старые первыми. Решение, сменившее версию, пишет свои записи одним моментом
 * с новой версией; записи той же версии позже — автоповторы и запросы без новых сведений — версию
 * не меняли и в изменения не входят.
 *
 * Суть записей без моментов времени (`summaries`) — для текста ошибки. Читать в той же транзакции,
 * что и карточку: тогда изменения согласованы с ней.
 */
export async function loadChangesSince(
  db: Kysely<DB>,
  taskNumber: number,
  version: number,
): Promise<{ changes: ActionJournalEntry[]; summaries: string[] }> {
  const rows = await auditEntries(db, taskNumber)
    .where('a.task_version', '>', version)
    .orderBy('a.at')
    .orderBy('a.id')
    .execute();
  const raisedAt = new Map<number, number>();
  for (const row of rows) {
    if (row.task_version !== null && !raisedAt.has(row.task_version)) {
      raisedAt.set(row.task_version, row.at.getTime());
    }
  }
  const raised = rows.filter(
    (row) => row.task_version !== null && raisedAt.get(row.task_version) === row.at.getTime(),
  );
  return { changes: raised.map(actionEntry), summaries: raised.map((row) => row.summary) };
}
