import {
  type UnparsedMessage,
  unparsedMessageListSchema,
  unparsedMessageSchema,
} from '@obmen/contracts';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiRequest, polling } from '@/shared/api';

/** Ключ всех страниц списка: после разбора они перечитываются. */
export const UNPARSED_MESSAGES_KEY = ['unparsed-messages'] as const;

/**
 * Страница неразобранных сообщений по параметрам запроса. Пока грузится страница с новыми
 * параметрами, на экране остаются прежние строки (`keepPreviousData`).
 */
export function unparsedMessagesQuery(apiQuery: string) {
  return queryOptions({
    queryKey: [...UNPARSED_MESSAGES_KEY, apiQuery],
    queryFn: ({ signal }) =>
      apiRequest(`/api/operator/unparsed-messages?${apiQuery}`, {
        schema: unparsedMessageListSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
    ...polling,
  });
}

/** «Отметить разобранным». Ответ — сообщение с разбором. */
export function resolveUnparsedMessage(id: string, comment: string): Promise<UnparsedMessage> {
  return apiRequest(`/api/operator/unparsed-messages/${encodeURIComponent(id)}/resolve`, {
    method: 'POST',
    body: { comment },
    schema: unparsedMessageSchema,
  });
}
