import { z } from 'zod';
import { textPartSchema } from './initiator-tasks.js';
import {
  enumListParamSchema,
  flagParamSchema,
  listPageSchema,
  pageParamSchema,
  pageSizeParamSchema,
  periodParamsShape,
  searchParamSchema,
  sortParamSchema,
  withPeriodOrder,
} from './lists.js';
import { recipientSchema } from './recipients.js';
import {
  isoDateTimeSchema,
  MAX_INTEGER_COLUMN,
  MAX_TASK_NUMBER,
  TASK_STATUSES,
  taskStatusSchema,
} from './tasks.js';

/**
 * Семь технических состояний под пятью статусами (ADR-0016). Их видит только оператор.
 * Порядок — порядок сортировки, как у enum в БД.
 */
export const TECH_STATES = [
  'awaiting_attempt',
  'stopped_format_error',
  'awaiting_result',
  'result_received',
  'rejection_received',
  'closed_without_receipt',
  'closed_with_receipt',
] as const;
export const techStateSchema = z.enum(TECH_STATES);
export type TechState = z.infer<typeof techStateSchema>;

/** Названия технических состояний для фильтров; те же, что отдаёт API в `techStateLabel`. */
export const TECH_STATE_LABELS: Record<TechState, string> = {
  awaiting_attempt: 'Ждёт попытки',
  stopped_format_error: 'Остановлено: ошибка формата',
  awaiting_result: 'Ждёт результата',
  result_received: 'Результат получен',
  rejection_received: 'Отказ получен',
  closed_without_receipt: 'Снято с контроля, квитанции нет',
  closed_with_receipt: 'Снято с контроля, есть квитанция',
};

const TASK_NUMBER_MESSAGE = 'Номер задания — целое число от 1';

/**
 * Номер задания строкой — в адресе карточки, в параметре списка и в строке поиска: десятичные
 * цифры, от 1 до {@link MAX_TASK_NUMBER}. Одно правило для сервера и интерфейса.
 */
export const taskNumberParamSchema = z
  .string({ error: TASK_NUMBER_MESSAGE })
  .regex(/^\d{1,10}$/, TASK_NUMBER_MESSAGE)
  .transform(Number)
  .pipe(z.number().min(1, TASK_NUMBER_MESSAGE).max(MAX_TASK_NUMBER, 'Такого номера задания нет'));

/** Человек в ответах: инициатор задания, оператор, автор записи журнала. */
export const personSchema = z.object({
  id: z.number().int(),
  name: z.string(),
});
export type Person = z.infer<typeof personSchema>;

/**
 * Ссылка на запуск сверки (ADR-0014): какой запуск и кто его начал. Её несут сведения и записи
 * журнала, которые изменила сверка, и записи очереди, которые она поставила.
 */
export const reconciliationRunRefSchema = z.object({
  id: z.string(),
  startedBy: personSchema,
  startedAt: isoDateTimeSchema,
});
export type ReconciliationRunRef = z.infer<typeof reconciliationRunRefSchema>;

/** Поля сортировки «Всех заданий». Статусы сортируются в порядке {@link TASK_STATUSES}. */
export const OPERATOR_TASK_SORT_FIELDS = ['number', 'updatedAt', 'amount', 'status'] as const;
export type OperatorTaskSortField = (typeof OPERATOR_TASK_SORT_FIELDS)[number];

/** Сортировка по умолчанию: сначала недавно изменённые. */
export const DEFAULT_OPERATOR_TASK_SORT = '-updatedAt';

/**
 * Параметры `GET /api/operator/tasks`. Все фильтры складываются через «и».
 *
 * - `number` — номер задания, `operationKey` — ключ операции целиком.
 * - `initiatorId` — инициатор из `GET /api/operator/initiators`.
 * - `recipient` — часть названия или кода получателя.
 * - `status`, `techState` — одно или несколько значений через запятую.
 * - `from`, `to` — период создания задания: `from` включительно, `to` не включая.
 * - `closedByOperator` — задание закрывалось оператором, даже если потом возобновлено.
 * - `page` с 1, `size` — 25, 50 или 100, `sort` — `поле` или `-поле`.
 */
export const operatorTaskListQuerySchema = withPeriodOrder(
  z.object({
    number: taskNumberParamSchema.optional(),
    operationKey: z
      .string({ error: 'Ключ операции — UUID целиком' })
      .trim()
      .pipe(z.uuid('Ключ операции — UUID целиком'))
      .optional(),
    initiatorId: z.coerce
      .number({ error: 'Инициатор — номер учётной записи' })
      .int('Инициатор — номер учётной записи')
      .min(1, 'Инициатор — номер учётной записи')
      .max(MAX_INTEGER_COLUMN, 'Инициатор — номер учётной записи')
      .optional(),
    recipient: searchParamSchema,
    status: enumListParamSchema(
      TASK_STATUSES,
      `Статус: одно или несколько из ${TASK_STATUSES.join(', ')}`,
    ),
    techState: enumListParamSchema(
      TECH_STATES,
      `Техническое состояние: одно или несколько из ${TECH_STATES.join(', ')}`,
    ),
    ...periodParamsShape,
    closedByOperator: flagParamSchema,
    page: pageParamSchema,
    size: pageSizeParamSchema,
    sort: sortParamSchema(OPERATOR_TASK_SORT_FIELDS, DEFAULT_OPERATOR_TASK_SORT),
  }),
);
/** Параметры списка после проверки: значения по умолчанию подставлены. */
export type OperatorTaskListQuery = z.output<typeof operatorTaskListQuerySchema>;

/** Строка «Всех заданий». */
export const operatorTaskListItemSchema = z.object({
  number: z.number().int(),
  operationKey: z.uuid(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  initiator: personSchema,
  recipient: recipientSchema,
  amountKopecks: z.number().int(),
  status: taskStatusSchema,
  statusLabel: z.string(),
  techState: techStateSchema,
  techStateLabel: z.string(),
  /** С какого момента задание в этом техническом состоянии. */
  techStateSince: isoDateTimeSchema,
  /** Закрывалось оператором («Считать выполненным»), даже если потом возобновлено. */
  closedByOperator: z.boolean(),
});
export type OperatorTaskListItem = z.infer<typeof operatorTaskListItemSchema>;

/** Ответ `GET /api/operator/tasks`: страница заданий и их общее число по фильтрам. */
export const operatorTaskListSchema = listPageSchema(operatorTaskListItemSchema);
export type OperatorTaskList = z.infer<typeof operatorTaskListSchema>;

/** Ответ `GET /api/operator/initiators`: инициаторы для фильтра «Всех заданий», по имени. */
export const initiatorListSchema = z.object({ items: z.array(personSchema) });
export type InitiatorList = z.infer<typeof initiatorListSchema>;

// ---------------------------------------------------------------------------------------------
// Карточка задания для оператора.

/** Действия оператора над заданием (ADR-0016). */
export const OPERATOR_ACTIONS = [
  'retry_now',
  'query_state',
  'consider_done',
  'resume',
  'resolve',
] as const;
export type OperatorAction = (typeof OPERATOR_ACTIONS)[number];

/** Доступно ли действие сейчас, а если нет — почему. Ответ ядра правил. */
export const operatorActionAvailabilitySchema = z.object({
  action: z.enum(OPERATOR_ACTIONS),
  label: z.string(),
  available: z.boolean(),
  /** Почему недоступно, текстом для оператора; у доступного — `null`. */
  reason: z.string().nullable(),
});
export type OperatorActionAvailability = z.infer<typeof operatorActionAvailabilitySchema>;

/** Записи очереди: причины, которые снимает только оператор. */
export const QUEUE_RECORD_KINDS = ['contradiction', 'after_close', 'discrepancy'] as const;
export type QueueRecordKind = (typeof QUEUE_RECORD_KINDS)[number];

/** Неразобранная запись очереди на задании. */
export const openQueueRecordSchema = z.object({
  id: z.string(),
  kind: z.enum(QUEUE_RECORD_KINDS),
  kindLabel: z.string(),
  critical: z.boolean(),
  /** Суть одной строкой, с риска: «Возможна двойная выплата · документ 104113». */
  summary: z.string(),
  /** Полное описание: что случилось и почему это риск. */
  description: z.string(),
  createdAt: isoDateTimeSchema,
  /** Запуск сверки, который нашёл расхождение; у других записей — `null`. */
  reconciliationRun: reconciliationRunRefSchema.nullable(),
});
export type OpenQueueRecord = z.infer<typeof openQueueRecordSchema>;

/** Что система сделает сама, когда наступит срок. */
export const NEXT_ACTION_KINDS = ['attempt', 'status_query'] as const;
export type NextActionKind = (typeof NEXT_ACTION_KINDS)[number];

/** Кто запустил попытку: Система, «Повторить сейчас» или «Возобновить доставку». */
export const ATTEMPT_TRIGGERS = ['system', 'retry_now', 'resume'] as const;

/** Исход попытки; «отправляется» — попытка в пути. */
export const ATTEMPT_OUTCOMES = [
  'sending',
  'receipt',
  'rejected',
  'format_error',
  'attempt_expired',
  'temporary_failure',
  'unparsed',
  'unknown',
] as const;

/** Кто запросил состояние. */
export const STATUS_QUERY_INITIATORS = ['system', 'operator'] as const;

/** Исход запроса состояния. */
export const STATUS_QUERY_OUTCOMES = [
  'info_received',
  'not_found',
  'not_found_final',
  'temporary_failure',
  'unparsed',
] as const;

/** Откуда пришли сведения исполнителя. */
export const INFO_SOURCES = ['attempt', 'message', 'status_query', 'reconciliation'] as const;

/**
 * Вид сведений исполнителя: квитанция, результат или отказ. В ядре правил есть ещё вид
 * последних применённых сведений с «нет» — это другой список.
 */
export const EXECUTOR_INFO_KINDS = ['receipt', 'result', 'rejection'] as const;

/** Вердикт применения сведений (ADR-0006). */
export const VERDICTS = ['applied', 'stale', 'duplicate', 'contradiction'] as const;

/** Итог разбора сообщения, которое приложение не смогло применить. */
export const UNPARSED_RESULTS = ['unparsed', 'unknown_key'] as const;

/** Комментарий к «Отметить разобранным»: не длиннее этого числа символов после обрезки пробелов. */
export const COMMENT_MAX_LENGTH = 1000;

/**
 * Комментарий оператора к «Отметить разобранным» (неразобранное сообщение, запись очереди):
 * обязателен, после обрезки пробелов не пустой, не длиннее {@link COMMENT_MAX_LENGTH} символов.
 */
export const operatorCommentSchema = z
  .string({ error: 'Напишите комментарий' })
  .trim()
  .min(1, 'Напишите комментарий')
  .max(COMMENT_MAX_LENGTH, `Комментарий не длиннее ${COMMENT_MAX_LENGTH} символов`);

/** Разбор оператором: кто, когда, с каким комментарием. */
export const resolutionSchema = z.object({
  by: personSchema,
  at: isoDateTimeSchema,
  comment: z.string(),
});
export type Resolution = z.infer<typeof resolutionSchema>;

/**
 * Ответ исполнителя на попытку или запрос состояния, который не удалось разобрать: тело как пришло
 * и сообщение среди неразобранных (`GET /api/operator/unparsed-messages?message=<messageId>`).
 */
export const unparsedResponseSchema = z.object({
  messageId: z.string(),
  body: z.string(),
});
export type UnparsedResponse = z.infer<typeof unparsedResponseSchema>;

/** Попытка: идентификатор (он же у исполнителя), номер, время захвата, срок действия, исход. */
export const attemptJournalEntrySchema = z.object({
  type: z.literal('attempt'),
  /** Время захвата: попытка записана до отправки. */
  at: isoDateTimeSchema,
  id: z.uuid(),
  attemptNumber: z.number().int(),
  trigger: z.enum(ATTEMPT_TRIGGERS),
  triggerLabel: z.string(),
  expiresAt: isoDateTimeSchema,
  outcome: z.enum(ATTEMPT_OUTCOMES),
  outcomeLabel: z.string(),
  outcomeAt: isoDateTimeSchema.nullable(),
  /** Подробность сбоя: код HTTP, сетевая ошибка, текст ошибки формата. */
  failureDetail: z.string().nullable(),
  /** Ответ исполнителя, если его не удалось разобрать. */
  unparsedResponse: unparsedResponseSchema.nullable(),
});

/** Запрос состояния: кто запросил, когда, исход. */
export const statusQueryJournalEntrySchema = z.object({
  type: z.literal('status_query'),
  at: isoDateTimeSchema,
  id: z.string(),
  initiatedBy: z.enum(STATUS_QUERY_INITIATORS),
  /** Оператор, который запросил состояние; у запросов Системы — `null`. */
  actor: personSchema.nullable(),
  finishedAt: isoDateTimeSchema,
  outcome: z.enum(STATUS_QUERY_OUTCOMES),
  outcomeLabel: z.string(),
  failureDetail: z.string().nullable(),
  /** Ответ исполнителя, если его не удалось разобрать. */
  unparsedResponse: unparsedResponseSchema.nullable(),
});

/** Сведения исполнителя с вердиктом и исходным видом. */
export const infoJournalEntrySchema = z.object({
  type: z.literal('info'),
  /** Время получения. */
  at: isoDateTimeSchema,
  id: z.string(),
  source: z.enum(INFO_SOURCES),
  sourceLabel: z.string(),
  /** Попытка, запрос состояния или сообщение, с которыми пришли сведения. */
  attemptId: z.uuid().nullable(),
  statusQueryId: z.string().nullable(),
  messageId: z.string().nullable(),
  /** Номер сообщения внутри операции. */
  seq: z.number().int(),
  kind: z.enum(EXECUTOR_INFO_KINDS),
  kindLabel: z.string(),
  result: z.object({ paymentDocument: z.string(), executedAt: isoDateTimeSchema }).nullable(),
  rejection: z.object({ code: z.string(), text: z.string() }).nullable(),
  verdict: z.enum(VERDICTS),
  verdictLabel: z.string(),
  /** Исходный вид: состояние операции или сообщение, как их прислал исполнитель. */
  raw: z.json(),
  /** Сведения получены сверкой: её запуск и кто его начал; иначе — `null`. */
  reconciliationRun: reconciliationRunRefSchema.nullable(),
});

/** Исходный вид сведений: JSON как прислал исполнитель. */
export type RawJson = z.infer<typeof infoJournalEntrySchema>['raw'];

/** Сообщение исполнителя по заданию, которое не удалось разобрать: тело как пришло. */
export const messageJournalEntrySchema = z.object({
  type: z.literal('message'),
  at: isoDateTimeSchema,
  id: z.string(),
  parseResult: z.enum(UNPARSED_RESULTS),
  parseResultLabel: z.string(),
  body: z.string(),
  resolution: resolutionSchema.nullable(),
});

/** Запись журнала действий: человек или Система. */
export const actionJournalEntrySchema = z.object({
  type: z.literal('action'),
  at: isoDateTimeSchema,
  id: z.string(),
  /** Вид действия из журнала действий. */
  action: z.string(),
  /** Автор; `null` — Система. */
  actor: personSchema.nullable(),
  /** Суть; моменты времени — частями, как в карточке инициатора. */
  text: z.array(textPartSchema),
  /** Причина или комментарий. */
  reason: z.string().nullable(),
  /** Действие Системы по итогам сверки: её запуск и кто его начал; иначе — `null`. */
  reconciliationRun: reconciliationRunRefSchema.nullable(),
});

/** Запись журнала обмена. */
export const journalEntrySchema = z.discriminatedUnion('type', [
  attemptJournalEntrySchema,
  statusQueryJournalEntrySchema,
  infoJournalEntrySchema,
  messageJournalEntrySchema,
  actionJournalEntrySchema,
]);
export type JournalEntry = z.infer<typeof journalEntrySchema>;

/**
 * Карточка задания для оператора: `GET /api/operator/tasks/{number}`. Содержание только для
 * чтения, статус и техническое состояние, расписание, действия с причинами недоступности,
 * открытые записи очереди и журнал обмена (ADR-0014, ADR-0016).
 */
export const operatorTaskCardSchema = z.object({
  number: z.number().int(),
  operationKey: z.uuid(),
  /** Версия карточки: действия оператора присылают её обратно (ADR-0013). */
  version: z.number().int(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  initiator: personSchema,
  recipient: recipientSchema,
  amountKopecks: z.number().int(),
  purpose: z.string(),
  /** Отметка «Это отдельное задание» при создании. */
  separateTask: z.boolean(),
  replacesNumber: z.number().int().nullable(),
  replacedByNumber: z.number().int().nullable(),

  status: taskStatusSchema,
  statusLabel: z.string(),
  techState: techStateSchema,
  techStateLabel: z.string(),
  techStateSince: isoDateTimeSchema,

  /** Что и когда система сделает сама; `null` — ничего не запланировано. */
  nextAction: z.object({ kind: z.enum(NEXT_ACTION_KINDS), at: isoDateTimeSchema }).nullable(),
  /** Попытка или запрос состояния идёт прямо сейчас. */
  exchangeInProgress: z.boolean(),
  /** Начало текущей серии временных сбоев: «Исполнитель недоступен с …». */
  failingSince: isoDateTimeSchema.nullable(),
  /** Окончательный ответ «такой операции нет»: после него запросов состояния нет. */
  notFoundFinalAt: isoDateTimeSchema.nullable(),

  /** Последние применённые сведения. */
  receiptAt: isoDateTimeSchema.nullable(),
  infoSource: z.enum(INFO_SOURCES).nullable(),
  infoSourceLabel: z.string().nullable(),
  result: z.object({ paymentDocument: z.string(), executedAt: isoDateTimeSchema }).nullable(),
  rejection: z.object({ code: z.string(), text: z.string() }).nullable(),
  /** Закрытие «Считать выполненным», если задание сейчас закрыто. */
  closure: z
    .object({ closedAt: isoDateTimeSchema, reason: z.string(), closedBy: personSchema.nullable() })
    .nullable(),

  /** Все пять действий по порядку с признаком доступности и причиной от ядра правил. */
  actions: z.array(operatorActionAvailabilitySchema),
  queueRecords: z.array(openQueueRecordSchema),
  /** Одна хронология, старые записи первыми. */
  journal: z.array(journalEntrySchema),
});
export type OperatorTaskCard = z.infer<typeof operatorTaskCardSchema>;

// ---------------------------------------------------------------------------------------------
// Действия оператора над заданием.

const VERSION_MESSAGE = 'Версия карточки — целое число от 1';

/**
 * Тело действия оператора над заданием: версия карточки, которую оператор видел, когда решал
 * (ADR-0013). Действия с причиной добавляют её поле к этой схеме (`.extend`).
 */
export const operatorTaskActionRequestSchema = z.object({
  version: z
    .number({ error: VERSION_MESSAGE })
    .int(VERSION_MESSAGE)
    .min(1, VERSION_MESSAGE)
    .max(MAX_INTEGER_COLUMN, VERSION_MESSAGE),
});
export type OperatorTaskActionRequest = z.infer<typeof operatorTaskActionRequestSchema>;

/**
 * Подробности `409 task_changed`: свежая карточка и что изменилось после версии клиента —
 * записи журнала действий, которые меняли версию, старые первыми.
 */
export const taskChangedDetailsSchema = z.object({
  card: operatorTaskCardSchema,
  changes: z.array(actionJournalEntrySchema),
});
export type TaskChangedDetails = z.infer<typeof taskChangedDetailsSchema>;

/**
 * Ответ `POST /api/operator/tasks/{number}/query-state`: новая карточка и итог запроса —
 * исход, как его записал журнал обмена, и что ответил исполнитель, одной строкой для оператора.
 */
export const queryStateResultSchema = z.object({
  card: operatorTaskCardSchema,
  query: z.object({
    outcome: z.enum(STATUS_QUERY_OUTCOMES),
    text: z.string(),
  }),
});
export type QueryStateResult = z.infer<typeof queryStateResultSchema>;

/**
 * Причина «Считать выполненным» (ADR-0008): обязательна, после обрезки пробелов не пустая,
 * не длиннее {@link COMMENT_MAX_LENGTH} символов — то же правило, что у комментария.
 */
export const operatorReasonSchema = z
  .string({ error: 'Напишите причину' })
  .trim()
  .min(1, 'Напишите причину')
  .max(COMMENT_MAX_LENGTH, `Причина не длиннее ${COMMENT_MAX_LENGTH} символов`);

/** Тело «Считать выполненным»: версия карточки и причина закрытия. */
export const considerDoneRequestSchema = operatorTaskActionRequestSchema.extend({
  reason: operatorReasonSchema,
});
export type ConsiderDoneRequest = z.infer<typeof considerDoneRequestSchema>;
