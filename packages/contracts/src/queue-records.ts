import { z } from 'zod';
import {
  openQueueRecordSchema,
  operatorCommentSchema,
  operatorTaskActionRequestSchema,
  operatorTaskCardSchema,
  resolutionSchema,
} from './operator-tasks.js';

/**
 * Тело `POST /api/operator/queue-records/{id}/resolve` — «Отметить разобранным» запись очереди
 * с обязательным комментарием. Версия карточки (ADR-0013) обязательна у записи на задании:
 * разбор — действие над заданием, и оно отвергается, если задание изменилось. У расхождения
 * по операции, которой у нас нет, карточки и версии нет.
 */
export const queueRecordResolveRequestSchema = z.object({
  version: operatorTaskActionRequestSchema.shape.version.optional(),
  comment: operatorCommentSchema,
});
export type QueueRecordResolveRequest = z.infer<typeof queueRecordResolveRequestSchema>;

/**
 * То же тело для записи на задании: версия обязательна. Есть ли у записи задание, знает только
 * сервер, поэтому он проверяет тело этой схемой, когда нашёл запись.
 */
export const taskQueueRecordResolveRequestSchema = operatorTaskActionRequestSchema.extend({
  comment: operatorCommentSchema,
});

/** Разобранная запись очереди: что это было и кто, когда, с каким комментарием её разобрал. */
export const resolvedQueueRecordSchema = openQueueRecordSchema.extend({
  /** Задание записи; `null` — расхождение по операции, которой у нас нет. */
  taskNumber: z.number().int().nullable(),
  operationKey: z.uuid(),
  resolution: resolutionSchema,
});
export type ResolvedQueueRecord = z.infer<typeof resolvedQueueRecordSchema>;

/**
 * Ответ на разбор записи очереди: запись с разбором и новая карточка её задания. У записи без
 * задания карточки нет — `null`.
 */
export const queueRecordResolutionSchema = z.object({
  record: resolvedQueueRecordSchema,
  card: operatorTaskCardSchema.nullable(),
});
export type QueueRecordResolution = z.infer<typeof queueRecordResolutionSchema>;
