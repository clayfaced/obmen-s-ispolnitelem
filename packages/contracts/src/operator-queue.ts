import { z } from 'zod';
import {
  openQueueRecordSchema,
  operatorActionAvailabilitySchema,
  techStateSchema,
} from './operator-tasks.js';
import { recipientSchema } from './recipients.js';
import { isoDateTimeSchema, taskStatusSchema } from './tasks.js';

/**
 * Шесть причин очереди оператора в порядке групп (ADR-0016). Первые три вычисляются
 * из технического состояния и порогов, остальные три — неразобранные записи очереди.
 */
export const QUEUE_REASONS = [
  'slow_delivery',
  'no_result',
  'format_error',
  'contradiction',
  'after_close',
  'discrepancy',
] as const;
export const queueReasonSchema = z.enum(QUEUE_REASONS);
export type QueueReason = z.infer<typeof queueReasonSchema>;

/** Сколько самых старых элементов группы отдаёт `GET /api/operator/queue`; число всех — `total`. */
export const QUEUE_GROUP_LIMIT = 100;

/** Задание в очереди: по чему его узнать и в каком оно состоянии. */
export const queueTaskSchema = z.object({
  number: z.number().int(),
  /**
   * Версия карточки на момент чтения очереди: быстрое действие строки отправляет её, и действие
   * отвергается, если задание изменилось с тех пор, как оператор увидел строку (ADR-0013).
   */
  version: z.number().int(),
  recipient: recipientSchema,
  amountKopecks: z.number().int(),
  status: taskStatusSchema,
  statusLabel: z.string(),
  techState: techStateSchema,
  techStateLabel: z.string(),
  techStateSince: isoDateTimeSchema,
});
export type QueueTask = z.infer<typeof queueTaskSchema>;

/**
 * Элемент группы: задание или, у расхождения по операции, которой у нас нет, только ключ
 * операции. Одно задание может быть в нескольких группах.
 */
export const queueItemSchema = z.object({
  /** С какого момента задание в этой причине. */
  since: isoDateTimeSchema,
  operationKey: z.uuid(),
  /** `null` — расхождение по операции, которой у нас нет. */
  task: queueTaskSchema.nullable(),
  /**
   * Быстрое действие строки у причин, которые уходят сами: «Повторить сейчас» у «Долго не
   * доставляется» и «Ошибки формата», «Запросить состояние» у «Нет результата». Доступность
   * и причина недоступности — от ядра правил, как в карточке. У причин-записей — `null`:
   * их разбирают в карточке.
   */
  quickAction: operatorActionAvailabilitySchema.nullable(),
  /** Неразобранные записи этой причины, старые первыми; у причин из состояния — пусто. */
  records: z.array(openQueueRecordSchema),
});
export type QueueItem = z.infer<typeof queueItemSchema>;

export const queueGroupSchema = z.object({
  reason: queueReasonSchema,
  label: z.string(),
  /** Сколько всего элементов в группе. */
  total: z.number().int(),
  /** Не больше {@link QUEUE_GROUP_LIMIT} самых старых, старые первыми. */
  items: z.array(queueItemSchema),
});
export type QueueGroup = z.infer<typeof queueGroupSchema>;

/** Ответ `GET /api/operator/queue`: все шесть групп в порядке {@link QUEUE_REASONS}, пустые тоже. */
export const operatorQueueSchema = z.object({
  groups: z.array(queueGroupSchema),
});
export type OperatorQueue = z.infer<typeof operatorQueueSchema>;

/** Ответ `GET /api/operator/counters`: счётчики для навигации оператора. */
export const operatorCountersSchema = z.object({
  /** Сколько заданий в очереди; задание в нескольких группах считается один раз. */
  queue: z.number().int(),
  /** Сколько заданий в каждой группе. */
  byReason: z.record(queueReasonSchema, z.number().int()),
  /** Неразобранные сообщения исполнителя: не разобраны приложением и не разобраны оператором. */
  unparsedMessages: z.number().int(),
});
export type OperatorCounters = z.infer<typeof operatorCountersSchema>;
