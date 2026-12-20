import { z } from 'zod';
import { listPageSchema, pageParamSchema, pageSizeParamSchema, rowIdParamSchema } from './lists.js';
import { operatorCommentSchema, resolutionSchema, UNPARSED_RESULTS } from './operator-tasks.js';
import { isoDateTimeSchema } from './tasks.js';

/**
 * Неразобранные сообщения (ADR-0007, ADR-0014, ADR-0018): что прислал исполнитель, когда
 * приложение не смогло это разобрать, — входящее сообщение, ответ на попытку или ответ на запрос
 * состояния. Оператор отмечает их разобранными с комментарием.
 */

/** Фильтр списка: «Не разобраны», «Разобраны», «Все». */
export const UNPARSED_MESSAGE_STATES = ['unresolved', 'resolved', 'all'] as const;
export type UnparsedMessageState = (typeof UNPARSED_MESSAGE_STATES)[number];

/** Без фильтра — то, что ещё ждёт оператора. */
export const DEFAULT_UNPARSED_MESSAGE_STATE: UnparsedMessageState = 'unresolved';

/**
 * Параметры `GET /api/operator/unparsed-messages`: фильтр, страница с 1 и размер — 25, 50 или 100.
 * Новые сообщения первыми. `message` — одно сообщение по идентификатору (переход из журнала
 * обмена карточки к записи); фильтр разбора действует и вместе с ним.
 */
export const unparsedMessageListQuerySchema = z.object({
  state: z
    .enum(UNPARSED_MESSAGE_STATES, { error: 'Фильтр: unresolved, resolved или all' })
    .default(DEFAULT_UNPARSED_MESSAGE_STATE),
  message: rowIdParamSchema.optional(),
  page: pageParamSchema,
  size: pageSizeParamSchema,
});
export type UnparsedMessageListQuery = z.output<typeof unparsedMessageListQuerySchema>;

/** Откуда текст: входящее сообщение исполнителя, ответ на попытку, ответ на запрос состояния. */
export const UNPARSED_MESSAGE_SOURCES = [
  'message',
  'attempt_response',
  'status_query_response',
] as const;
export type UnparsedMessageSource = (typeof UNPARSED_MESSAGE_SOURCES)[number];

/** Неразобранное сообщение: текст как пришёл, время прихода, источник, задание и разбор. */
export const unparsedMessageSchema = z.object({
  id: z.string(),
  receivedAt: isoDateTimeSchema,
  source: z.enum(UNPARSED_MESSAGE_SOURCES),
  sourceLabel: z.string(),
  /** Не разобрано или незнакомый ключ операции. */
  parseResult: z.enum(UNPARSED_RESULTS),
  parseResultLabel: z.string(),
  /** Текст как пришёл; у очень длинного — первые 64 КиБ с пометкой об обрезке. */
  body: z.string(),
  /** Ключ операции, найденный в тексте; `null` — не нашёлся. */
  operationKey: z.uuid().nullable(),
  /** Задание с этим ключом; `null` — ключа нет или такого задания у нас нет. */
  taskNumber: z.number().int().nullable(),
  /** Разбор оператором; `null` — ещё не разобрано. */
  resolution: resolutionSchema.nullable(),
});
export type UnparsedMessage = z.infer<typeof unparsedMessageSchema>;

/** Ответ `GET /api/operator/unparsed-messages`: страница и общее число по фильтру. */
export const unparsedMessageListSchema = listPageSchema(unparsedMessageSchema);
export type UnparsedMessageList = z.infer<typeof unparsedMessageListSchema>;

/** Тело `POST /api/operator/unparsed-messages/{id}/resolve`. */
export const resolveUnparsedMessageRequestSchema = z.object({ comment: operatorCommentSchema });
export type ResolveUnparsedMessageRequest = z.input<typeof resolveUnparsedMessageRequestSchema>;

/**
 * Подробности `422 action_unavailable`, если сообщение уже разобрал другой оператор:
 * сообщение как сейчас — с его разбором.
 */
export const alreadyResolvedDetailsSchema = z.object({ message: unparsedMessageSchema });
export type AlreadyResolvedDetails = z.infer<typeof alreadyResolvedDetailsSchema>;
