import type { JournalEntry, RawJson } from '@obmen/contracts';
import type { Kysely } from 'kysely';
import type { AttemptTrigger, AuditAction, DB, InfoKind } from '../db/schema.generated.js';
import {
  ATTEMPT_OUTCOME_LABELS,
  STATUS_QUERY_OUTCOME_LABELS,
} from '../exchange/delivery.service.js';
import { INFO_SOURCE_LABELS, VERDICT_LABELS } from '../rules/index.js';
import { timelineText } from './timeline-text.js';

const ATTEMPT_TRIGGER_LABELS: Record<AttemptTrigger, string> = {
  system: 'Система',
  retry_now: 'Повторить сейчас',
  resume: 'Возобновить доставку',
};

const INFO_KIND_LABELS: Record<Exclude<InfoKind, 'none'>, string> = {
  receipt: 'квитанция',
  result: 'результат',
  rejection: 'отказ',
};

const UNPARSED_RESULT_LABELS = {
  unparsed: 'не разобрано',
  unknown_key: 'незнакомый ключ операции',
} as const;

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
    .selectFrom('executor_info')
    .selectAll()
    .where('task_number', '=', taskNumber)
    .orderBy('received_at')
    .orderBy('id')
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
  const actions = await db
    .selectFrom('audit_log as a')
    .leftJoin('users as u', 'u.id', 'a.actor_id')
    .select([
      'a.id',
      'a.at',
      'a.action',
      'a.summary',
      'a.reason',
      'a.details',
      'u.id as actor_id',
      'u.display_name as actor_name',
    ])
    .where('a.task_number', '=', taskNumber)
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
        parseResultLabel: UNPARSED_RESULT_LABELS[message.parse_result],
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
    });
  }

  for (const action of actions) {
    entries.push({
      type: 'action',
      at: action.at.toISOString(),
      id: action.id,
      action: action.action,
      actor:
        action.actor_id === null ? null : { id: action.actor_id, name: action.actor_name ?? '' },
      text: timelineText(action.summary, action.details),
      reason: action.reason,
    });
  }

  // Сортировка устойчива: записи одного вида с одним временем остаются в порядке запроса.
  return entries.sort(
    (a, b) =>
      Date.parse(a.at) - Date.parse(b.at) || SAME_TIME_ORDER[a.type] - SAME_TIME_ORDER[b.type],
  );
}
