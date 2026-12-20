import type {
  AttemptOutcome,
  AttemptTrigger,
  ExecutorMessageSource,
  MessageParseResult,
  QueueRecordKind,
} from '../db/schema.generated.js';
import {
  afterColon,
  DISCREPANCY_CATEGORIES,
  type ExecutorInfo,
  type ReconciliationCategory,
  type StatusQueryRecordedOutcome,
  type Verdict,
  VERDICT_LABELS,
} from '../rules/index.js';

/**
 * Тексты обмена с исполнителем: подписи журнала обмена в карточке оператора и суть записей
 * журнала действий (ADR-0014). Одни для фонового процесса, входящих сообщений, карточки
 * и демо-данных, которые пишут те же строки.
 */

/** Кто запустил попытку. */
export const ATTEMPT_TRIGGER_LABELS: Record<AttemptTrigger, string> = {
  system: 'Система',
  retry_now: 'Повторить сейчас',
  resume: 'Возобновить доставку',
};

/** Исход попытки (ADR-0020). */
export const ATTEMPT_OUTCOME_LABELS: Record<AttemptOutcome, string> = {
  sending: 'отправляется',
  receipt: 'квитанция',
  rejected: 'отказ',
  format_error: 'ошибка формата',
  attempt_expired: 'попытка просрочена',
  temporary_failure: 'временный сбой',
  unparsed: 'ответ не разобран',
  unknown: 'исход неизвестен',
};

/** Исход запроса состояния. */
export const STATUS_QUERY_OUTCOME_LABELS: Record<StatusQueryRecordedOutcome, string> = {
  info_received: 'сведения получены',
  not_found: '«такой операции нет»',
  not_found_final: 'окончательное «такой операции нет»',
  temporary_failure: 'временный сбой',
  unparsed: 'ответ не разобран',
};

/** Вид сведений исполнителя. */
export const INFO_KIND_LABELS: Record<ExecutorInfo['kind'], string> = {
  receipt: 'квитанция',
  result: 'результат',
  rejection: 'отказ',
};

/** Итог разбора сообщения, отличный от «разобрано». */
export const UNPARSED_LABELS: Record<Exclude<MessageParseResult, 'parsed'>, string> = {
  unparsed: 'не разобрано',
  unknown_key: 'незнакомый ключ операции',
};

const withVerdict = (text: string, verdict: Verdict | null) =>
  verdict === null ? text : `${text} — ${VERDICT_LABELS[verdict]}`;

/** «Попытка № 1: квитанция — применено». */
export function attemptSummary(
  attemptNumber: number,
  outcome: AttemptOutcome,
  verdict: Verdict | null = null,
): string {
  return withVerdict(`Попытка № ${attemptNumber}: ${ATTEMPT_OUTCOME_LABELS[outcome]}`, verdict);
}

/** «Запрос состояния: сведения получены — повтор». */
export function statusQuerySummary(
  outcome: StatusQueryRecordedOutcome,
  verdict: Verdict | null,
): string {
  return withVerdict(`Запрос состояния: ${STATUS_QUERY_OUTCOME_LABELS[outcome]}`, verdict);
}

/** «Сообщение № 2: результат — применено». */
export function messageSummary(info: ExecutorInfo, verdict: Verdict): string {
  return withVerdict(`Сообщение № ${info.seq}: ${INFO_KIND_LABELS[info.kind]}`, verdict);
}

/** «Сообщение исполнителя: не разобрано». */
export function unparsedMessageSummary(result: Exclude<MessageParseResult, 'parsed'>): string {
  return `Сообщение исполнителя: ${UNPARSED_LABELS[result]}`;
}

/** Откуда текст, который приложение не разобрало. */
export const UNPARSED_SOURCE_LABELS: Record<ExecutorMessageSource, string> = {
  message: 'Сообщение исполнителя',
  attempt_response: 'Ответ на попытку',
  status_query_response: 'Ответ на запрос состояния',
};

/** «Ответ на попытку отмечен разобранным»: суть записи журнала о разборе оператором. */
export function unparsedResolvedSummary(source: ExecutorMessageSource): string {
  const marked = source === 'message' ? 'отмечено разобранным' : 'отмечен разобранным';
  return `${UNPARSED_SOURCE_LABELS[source]} ${marked}`;
}

/** Суть записи у отклонённого задания, которое заменило исправленное (ADR-0011). */
export function replacedSummary(correctedNumber: number): string {
  return `Заменено исправленным заданием № ${correctedNumber}`;
}

/**
 * Суть записи «Повторить сейчас». Если попытка уже в пути, вторая не запускается: следующая
 * уходит сразу после исхода текущей (ADR-0020).
 */
export function retryNowSummary(attemptInFlight: boolean): string {
  return attemptInFlight
    ? 'Повторить сейчас — попытка уйдёт после исхода текущей'
    : 'Повторить сейчас — попытка уйдёт сразу';
}

/**
 * Текст `409 task_changed` (ADR-0013): «Задание изменилось: …» и суть изменений после версии,
 * которую видел оператор.
 */
export function taskChangedMessage(summaries: readonly string[]): string {
  return summaries.length === 0
    ? 'Задание изменилось.'
    : `Задание изменилось: ${summaries.map(afterColon).join('; ')}.`;
}

/**
 * Итог «Запросить состояние» для оператора одной строкой (ADR-0009): что ответил исполнитель,
 * а если прислал сведения — что с ними стало: «Сведения получены: результат — применено».
 */
export function queryStateResultText(
  outcome: StatusQueryRecordedOutcome,
  received: { info: ExecutorInfo; verdict: Verdict } | null,
): string {
  switch (outcome) {
    case 'info_received':
      return received === null
        ? 'Сведения получены'
        : withVerdict(
            `Сведения получены: ${INFO_KIND_LABELS[received.info.kind]}`,
            received.verdict,
          );
    case 'not_found':
      return 'Такой операции у исполнителя нет';
    case 'not_found_final':
      return 'Такой операции у исполнителя нет — ответ окончательный, запросы прекращены';
    case 'temporary_failure':
      return 'Исполнитель недоступен';
    case 'unparsed':
      return 'Ответ исполнителя не разобран — он среди неразобранных сообщений';
  }
}

/** «Противоречивые сведения отмечены разобранными»: суть записи журнала о разборе записи очереди. */
const QUEUE_RECORD_RESOLVED_SUMMARIES: Record<QueueRecordKind, string> = {
  contradiction: 'Противоречивые сведения отмечены разобранными',
  after_close: 'Сведения после закрытия отмечены разобранными',
  discrepancy: 'Расхождение по сверке отмечено разобранным',
};

/**
 * Запись журнала о разборе записи очереди (ADR-0014): суть по виду записи, комментарий
 * оператора и что это была за запись. Одна для API и демо-данных.
 */
export function queueRecordResolvedEntry(
  record: { id: string; kind: QueueRecordKind; summary: string },
  comment: string,
) {
  return {
    action: 'resolved' as const,
    object: 'queue_record' as const,
    summary: QUEUE_RECORD_RESOLVED_SUMMARIES[record.kind],
    reason: comment,
    details: { queueRecordId: record.id, kind: record.kind, recordSummary: record.summary },
  };
}

/** Суть записи журнала о запуске сверки оператором. */
export const RECONCILIATION_STARTED_SUMMARY = 'Сверка запущена';

/**
 * Почему сверка не завершена: исполнитель не отдал список операций (с подробностью сбоя) или
 * ошибка приложения. Эта же причина видна на странице запуска.
 */
export function reconciliationFailureReason(executorDetail: string | null): string {
  return executorDetail === null
    ? 'Внутренняя ошибка приложения'
    : `Исполнитель не отдал список операций: ${afterColon(executorDetail)}`;
}

/** Суть записи журнала о незавершённой сверке. */
export function reconciliationFailedSummary(reason: string): string {
  return `Сверка не завершена: ${afterColon(reason)}`;
}

/**
 * Итог сверки одной строкой для журнала действий: сколько совпало, применено и расхождений.
 * Время и период в суть не входят: их интерфейс покажет в поясе браузера из записи запуска.
 */
export function reconciliationFinishedSummary(
  totals: Readonly<Record<ReconciliationCategory, number>>,
  critical: number,
): string {
  const discrepancies = DISCREPANCY_CATEGORIES.reduce((sum, category) => sum + totals[category], 0);
  const criticalPart = critical > 0 ? `, из них критических ${critical}` : '';
  const resolvedPart =
    totals.already_resolved > 0 ? `, уже разобрано ${totals.already_resolved}` : '';
  return `Сверка завершена: совпадает ${totals.match}, применено автоматически ${totals.applied}, расхождений ${discrepancies}${criticalPart}${resolvedPart}`;
}

/**
 * Суть записи журнала о расхождении, которое сверка поставила в очередь: критическое — словом,
 * затем суть записи с риска.
 */
export function discrepancyFoundSummary(item: { critical: boolean; summary: string }): string {
  return `${item.critical ? 'Критическое расхождение' : 'Расхождение'} по сверке: ${afterColon(item.summary)}`;
}
