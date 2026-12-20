/**
 * Словарь ядра правил: значения перечислений и поля задания, которые ядро читает и меняет.
 * Значения перечислений годятся и для enum PostgreSQL: модули пишут их в БД без перевода.
 */

/** Вид последних применённых сведений исполнителя (вход правила статуса). */
export const INFO_KINDS = ['none', 'receipt', 'result', 'rejection'] as const;
export type InfoKind = (typeof INFO_KINDS)[number];

/** Пять статусов для инициатора. Порядок значений — порядок сортировки. */
export const STATUSES = ['sending', 'accepted', 'done', 'rejected', 'closed'] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_LABELS: Record<Status, string> = {
  sending: 'Передаётся',
  accepted: 'Принято исполнителем',
  done: 'Выполнено',
  rejected: 'Отклонено',
  closed: 'Закрыто без подтверждения',
};

/** Семь технических состояний под пятью статусами (ADR-0016). Порядок значений — порядок сортировки. */
export const TECH_STATES = [
  'awaiting_attempt',
  'stopped_format_error',
  'awaiting_result',
  'result_received',
  'rejection_received',
  'closed_without_receipt',
  'closed_with_receipt',
] as const;
export type TechState = (typeof TECH_STATES)[number];

export const TECH_STATE_LABELS: Record<TechState, string> = {
  awaiting_attempt: 'Ждёт попытки',
  stopped_format_error: 'Остановлено: ошибка формата',
  awaiting_result: 'Ждёт результата',
  result_received: 'Результат получен',
  rejection_received: 'Отказ получен',
  closed_without_receipt: 'Снято с контроля, квитанции нет',
  closed_with_receipt: 'Снято с контроля, есть квитанция',
};

/** Откуда пришли сведения исполнителя. Все источники проходят одни правила (ADR-0016). */
export const INFO_SOURCES = ['attempt', 'message', 'status_query', 'reconciliation'] as const;
export type InfoSource = (typeof INFO_SOURCES)[number];

export const INFO_SOURCE_LABELS: Record<InfoSource, string> = {
  attempt: 'ответ на попытку',
  message: 'сообщение исполнителя',
  status_query: 'запрос состояния',
  reconciliation: 'получено сверкой',
};

/** Вердикт применения сведений (ADR-0006). */
export const VERDICTS = ['applied', 'stale', 'duplicate', 'contradiction'] as const;
export type Verdict = (typeof VERDICTS)[number];

export const VERDICT_LABELS: Record<Verdict, string> = {
  applied: 'применено',
  stale: 'устарело',
  duplicate: 'повтор',
  contradiction: 'противоречие',
};

/** Записи очереди: причины, которые снимает только оператор. */
export const QUEUE_RECORD_KINDS = ['contradiction', 'after_close', 'discrepancy'] as const;
export type QueueRecordKind = (typeof QUEUE_RECORD_KINDS)[number];

/** Причины, которые вычисляются из технического состояния и времени. */
export const STATE_REASONS = ['slow_delivery', 'no_result', 'format_error'] as const;
export type StateReason = (typeof STATE_REASONS)[number];

/** Шесть причин очереди оператора в порядке групп. */
export const QUEUE_REASONS = [...STATE_REASONS, ...QUEUE_RECORD_KINDS] as const;
export type QueueReason = (typeof QUEUE_REASONS)[number];

export const QUEUE_REASON_LABELS: Record<QueueReason, string> = {
  slow_delivery: 'Долго не доставляется',
  no_result: 'Нет результата',
  format_error: 'Ошибка формата',
  contradiction: 'Противоречивые сведения',
  after_close: 'Сведения после закрытия',
  discrepancy: 'Расхождение по сверке',
};

/** Действия оператора над заданием. */
export const OPERATOR_ACTIONS = [
  'retry_now',
  'query_state',
  'consider_done',
  'resume',
  'resolve',
] as const;
export type OperatorActionKind = (typeof OPERATOR_ACTIONS)[number];

export const OPERATOR_ACTION_LABELS: Record<OperatorActionKind, string> = {
  retry_now: 'Повторить сейчас',
  query_state: 'Запросить состояние',
  consider_done: 'Считать выполненным',
  resume: 'Возобновить доставку',
  resolve: 'Отметить разобранным',
};

/** Кто запустил попытку. */
export const ATTEMPT_TRIGGERS = ['system', 'retry_now', 'resume'] as const;
export type AttemptTrigger = (typeof ATTEMPT_TRIGGERS)[number];

/** Попытка, которую запросил оператор и которая ещё не началась. */
export type ManualAttemptKind = Exclude<AttemptTrigger, 'system'>;

/**
 * Момент времени внутри текста. Время показывается в часовом поясе читателя, поэтому ядро отдаёт
 * момент, а не готовые «ЧЧ:ММ». Предлог и дату ставит тот, кто показывает: `at` — когда
 * («в 12:03», «18 декабря в 12:03»), `since` — с какого момента («с 12:03», «с 18 декабря, 12:03»).
 */
export type TextMoment = { at: Date } | { since: Date };

/** Часть текста для инициатора: строка или момент времени. */
export type TextPart = string | TextMoment;

/** Сведения исполнителя: квитанция, результат или отказ с номером сообщения внутри операции. */
export type ExecutorInfo =
  | { kind: 'receipt'; seq: number }
  | { kind: 'result'; seq: number; paymentDocument: string; executedAt: Date }
  | { kind: 'rejection'; seq: number; reasonCode: string; reasonText: string };

/** Три входа правила статуса (ADR-0016, ADR-0021). */
export interface StatusInputs {
  infoKind: InfoKind;
  closed: boolean;
  formatStopped: boolean;
}

/**
 * Поля строки задания, которые читает и меняет ядро. Остальные поля задания (номер, ключ операции,
 * содержание, версия, аренда, кто закрыл) ядро не трогает: их ведут модули.
 */
export interface TaskRules extends StatusInputs {
  // Последние применённые сведения.
  /** Номер сообщения последних применённых сведений; 0 — сведений нет. */
  infoSeq: number;
  infoSource: InfoSource | null;
  /** Когда приложение получило квитанцию. */
  receiptAt: Date | null;
  paymentDocument: string | null;
  executedAt: Date | null;
  rejectionCode: string | null;
  rejectionText: string | null;

  // Закрытие («Считать выполненным»).
  closedAt: Date | null;
  closeReason: string | null;
  /** Закрывалось когда-либо: для фильтра «закрыто оператором» и текста инициатору. */
  everClosed: boolean;

  /**
   * Момент начала текущего технического состояния: от него считаются причины очереди. Для «ждёт
   * попытки» это начало доставки, для остальных — момент, когда задание в него перешло.
   */
  techStateSince: Date;
  /**
   * Начало доставки: создание задания или последнее «Возобновить доставку». От него считается
   * «Долго не доставляется», даже если между ними была остановка по ошибке формата (ADR-0016).
   */
  deliveryStartedAt: Date;

  // Расписание (ADR-0020).
  /** Срок следующего действия: попытки или запроса состояния. null — действий нет. */
  nextActionAt: Date | null;
  /** Пауза, с которой запланирован автоповтор; null — сбоев в серии не было или пауза сброшена. */
  retryPauseSeconds: number | null;
  /** Интервал, с которым запланирован запрос состояния; null — запрос идёт сразу. */
  statusQueryIntervalSeconds: number | null;
  /** Начало текущей серии временных сбоев: для текста «Исполнитель недоступен с …». */
  failingSince: Date | null;
  /** Срок действия последней начатой попытки (ADR-0018). null — попыток не было. */
  lastAttemptExpiresAt: Date | null;
  /** Оператор запросил попытку, а она ещё не началась. */
  pendingManualAttempt: ManualAttemptKind | null;
  /** Когда получен окончательный ответ «такой операции нет»: после него запросов нет. */
  notFoundFinalAt: Date | null;
}

/** Пороги модели состояний в секундах (ADR-0016): они же `Settings['thresholds']`. */
export interface RuleThresholds {
  /** Пауза автоповторов: с неё начинается удвоение. */
  retryPauseMinSeconds: number;
  /** Потолок паузы автоповторов. */
  retryPauseMaxSeconds: number;
  /** Через сколько задание, которое ждёт попытки, попадает в «Долго не доставляется». */
  slowDeliveryAfterSeconds: number;
  /** Первый запрос состояния после квитанции или закрытия. */
  firstStatusQueryAfterSeconds: number;
  /** Через сколько задание с квитанцией без результата попадает в «Нет результата». */
  noResultAfterSeconds: number;
  /** Потолок интервала запросов состояния. */
  statusQueryIntervalMaxSeconds: number;
  /** Срок действия попытки по часам приложения (ADR-0018). */
  attemptTtlSeconds: number;
  /** Запас к сроку попытки на расхождение часов. */
  attemptTtlMarginSeconds: number;
}
