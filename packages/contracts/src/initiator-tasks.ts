import { z } from 'zod';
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
  amountKopecksSchema,
  amountRublesSchema,
  isoDateTimeSchema,
  MAX_TASK_NUMBER,
  purposeSchema,
  TASK_STATUSES,
  taskStatusSchema,
} from './tasks.js';

const recipientIdSchema = z
  .number({ error: 'Выберите получателя' })
  .int('Выберите получателя')
  .positive('Выберите получателя');

/**
 * Тело `POST /api/initiator/tasks`.
 *
 * - `submissionKey` форма создаёт при открытии и повторяет при каждой отправке (ADR-0003):
 *   тот же ключ с тем же содержанием даёт уже созданное задание, с другим — `409`.
 * - `separateTask` — отметка «Это отдельное задание»: без неё похожее задание за 10 минут
 *   даёт `409 similar_task_exists`.
 * - `replacesNumber` — «Создать исправленное» (ADR-0011): номер своего задания «Отклонено»,
 *   которое ещё не заменено. Чужое и несуществующее — `404`, иное — `422 action_unavailable`.
 *   Заменяемое задание похожим не считается.
 */
export const createTaskRequestSchema = z.object({
  submissionKey: z.uuid('Ключ отправки — UUID'),
  recipientId: recipientIdSchema,
  amountKopecks: amountKopecksSchema,
  purpose: purposeSchema,
  separateTask: z.boolean().default(false),
  replacesNumber: z
    .number()
    .int('Номер задания — целое число')
    .min(1, 'Номер задания — целое число от 1')
    .max(MAX_TASK_NUMBER, 'Такого номера задания нет')
    .nullable()
    .default(null),
});
export type CreateTaskRequest = z.input<typeof createTaskRequestSchema>;

/**
 * Форма «Новое задание»: те же правила, что у запроса, но сумма вводится в рублях с копейками.
 * На выходе сумма уже в копейках (`amount`), ключ отправки форма добавляет сама.
 */
export const taskFormSchema = z.object({
  recipientId: recipientIdSchema,
  amount: amountRublesSchema,
  purpose: purposeSchema,
  separateTask: z.boolean(),
});
export type TaskFormInput = z.input<typeof taskFormSchema>;
export type TaskFormOutput = z.output<typeof taskFormSchema>;

/** Сколько минут назад созданное задание с тем же получателем и суммой считается похожим. */
export const SIMILAR_TASK_WINDOW_MINUTES = 10;

/** Ссылка на задание в ответах и ошибках. */
export const taskRefSchema = z.object({
  number: z.number().int(),
  createdAt: isoDateTimeSchema,
});
export type TaskRef = z.infer<typeof taskRefSchema>;

/** `details` ошибки `409 similar_task_exists`: похожее задание, на которое ведёт ссылка. */
export const similarTaskDetailsSchema = z.object({ similarTask: taskRefSchema });
export type SimilarTaskDetails = z.infer<typeof similarTaskDetailsSchema>;

/** `details` ошибки `409 submission_key_reused`: задание, уже созданное по этой форме. */
export const submissionKeyReusedDetailsSchema = z.object({ task: taskRefSchema });
export type SubmissionKeyReusedDetails = z.infer<typeof submissionKeyReusedDetailsSchema>;

/**
 * `details` ошибки `422 action_unavailable` при второй замене: исправленное задание, которое
 * уже заменило отклонённое (ADR-0011).
 */
export const alreadyReplacedDetailsSchema = z.object({ replacedBy: taskRefSchema });
export type AlreadyReplacedDetails = z.infer<typeof alreadyReplacedDetailsSchema>;

/**
 * Часть пояснения: строка или момент времени. Время интерфейс показывает в поясе браузера,
 * поэтому сервер отдаёт момент, а не готовые «ЧЧ:ММ». Предлог и дату ставит интерфейс:
 * `at` — когда («в 12:03», «18 декабря в 12:03»), `since` — с какого момента
 * («с 12:03», «с 18 декабря, 12:03»).
 */
export const textPartSchema = z.union([
  z.string(),
  z.object({ at: isoDateTimeSchema }),
  z.object({ since: isoDateTimeSchema }),
]);
export type TextPart = z.infer<typeof textPartSchema>;

/**
 * Факт парой «поле — значение» в блоке статуса карточки. Момент (`dateTime`) интерфейс
 * показывает полной датой в поясе браузера.
 */
export const initiatorFactSchema = z.union([
  z.object({ term: z.string(), text: z.string() }),
  z.object({ term: z.string(), dateTime: isoDateTimeSchema }),
]);
export type InitiatorFact = z.infer<typeof initiatorFactSchema>;

/** Предупреждение под статусом и факты рядом с ним, например кто закрыл задание (ADR-0008). */
export const initiatorWarningSchema = z.object({
  text: z.string(),
  facts: z.array(initiatorFactSchema),
});
export type InitiatorWarning = z.infer<typeof initiatorWarningSchema>;

/** Виды событий хронологии, которые видит инициатор (из журнала действий). */
export const TIMELINE_KINDS = [
  'task_created',
  'receipt',
  'result',
  'rejection',
  'closed',
  'resumed',
  'replaced',
] as const;
export const timelineKindSchema = z.enum(TIMELINE_KINDS);
export type TimelineKind = z.infer<typeof timelineKindSchema>;

export const timelineEntrySchema = z.object({
  at: isoDateTimeSchema,
  kind: timelineKindSchema,
  /** Строка хронологии; моменты времени — частями, как в пояснении. */
  text: z.array(textPartSchema),
});
export type TimelineEntry = z.infer<typeof timelineEntrySchema>;

/**
 * Карточка задания для инициатора: `GET /api/initiator/tasks/{number}` и ответ на создание.
 * Без ключа операции, попыток и других технических подробностей (ADR-0004).
 */
export const initiatorTaskCardSchema = z.object({
  number: z.number().int(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  recipient: recipientSchema,
  amountKopecks: z.number().int(),
  purpose: z.string(),
  status: taskStatusSchema,
  statusLabel: z.string(),
  /** «Ваше действие: требуется» — только у «Отклонено» без замены. */
  actionRequired: z.boolean(),
  actionLine: z.string(),
  /** Пояснение человеческим языком: чего ждать. Пустое, если всё сказано фактами. */
  text: z.array(textPartSchema),
  /** Пояснение к самому статусу — в подсказке у него. */
  statusHint: z.string().nullable(),
  /** Предупреждение у «Закрыто без подтверждения» с именем закрывшего оператора (ADR-0008). */
  warning: initiatorWarningSchema.nullable(),
  /** Факты под статусом парами «поле — значение», например время и причина закрытия. */
  facts: z.array(initiatorFactSchema),
  result: z.object({ paymentDocument: z.string(), executedAt: isoDateTimeSchema }).nullable(),
  rejection: z.object({ code: z.string(), text: z.string() }).nullable(),
  closure: z
    .object({
      closedAt: isoDateTimeSchema,
      reason: z.string(),
      /** Имя оператора, который закрыл задание: у него уточнять (ADR-0008). */
      closedBy: z.string().nullable(),
    })
    .nullable(),
  /** «Заменяет № …» и «Заменено № …» (ADR-0011). */
  replacesNumber: z.number().int().nullable(),
  replacedByNumber: z.number().int().nullable(),
  timeline: z.array(timelineEntrySchema),
});
export type InitiatorTaskCard = z.infer<typeof initiatorTaskCardSchema>;

/** Поля сортировки «Моих заданий». Статусы сортируются в порядке {@link TASK_STATUSES}. */
export const INITIATOR_TASK_SORT_FIELDS = ['number', 'updatedAt', 'amount', 'status'] as const;
export type InitiatorTaskSortField = (typeof INITIATOR_TASK_SORT_FIELDS)[number];

/** Сортировка по умолчанию: сначала недавно изменённые. */
export const DEFAULT_INITIATOR_TASK_SORT = '-updatedAt';

/**
 * Параметры `GET /api/initiator/tasks`.
 *
 * - `status` — один или несколько статусов через запятую.
 * - `from`, `to` — период создания задания: `from` включительно, `to` не включая.
 * - `q` — номер задания («1024», «№ 1024») или часть названия получателя.
 * - `needsAction` — только «Требуют моего действия»: «Отклонено» без замены.
 * - `page` с 1, `size` — 25, 50 или 100, `sort` — `поле` или `-поле`.
 */
export const initiatorTaskListQuerySchema = withPeriodOrder(
  z.object({
    status: enumListParamSchema(
      TASK_STATUSES,
      `Статус: одно или несколько из ${TASK_STATUSES.join(', ')}`,
    ),
    ...periodParamsShape,
    q: searchParamSchema,
    needsAction: flagParamSchema,
    page: pageParamSchema,
    size: pageSizeParamSchema,
    sort: sortParamSchema(INITIATOR_TASK_SORT_FIELDS, DEFAULT_INITIATOR_TASK_SORT),
  }),
);
/** Параметры списка после проверки: значения по умолчанию подставлены. */
export type InitiatorTaskListQuery = z.output<typeof initiatorTaskListQuerySchema>;

/** Строка «Моих заданий». */
export const initiatorTaskListItemSchema = z.object({
  number: z.number().int(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  recipient: recipientSchema,
  amountKopecks: z.number().int(),
  status: taskStatusSchema,
  statusLabel: z.string(),
  /** «Требует моего действия»: «Отклонено» без замены. */
  actionRequired: z.boolean(),
  /** Предупреждение у «Закрыто без подтверждения» (ADR-0008) — подсказка у значка в строке. */
  warning: z.string().nullable(),
});
export type InitiatorTaskListItem = z.infer<typeof initiatorTaskListItemSchema>;

/** Ответ `GET /api/initiator/tasks`: страница своих заданий и их общее число по фильтрам. */
export const initiatorTaskListSchema = listPageSchema(initiatorTaskListItemSchema);
export type InitiatorTaskList = z.infer<typeof initiatorTaskListSchema>;

/** Ответ `GET /api/initiator/counters`. */
export const initiatorCountersSchema = z.object({
  /** «Требуют моего действия»: свои задания «Отклонено» без замены. */
  needsAction: z.number().int(),
});
export type InitiatorCounters = z.infer<typeof initiatorCountersSchema>;
