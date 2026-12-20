import { auditActorListSchema, auditListSchema } from '@obmen/contracts';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiRequest, polling } from '@/shared/api';

/**
 * Страница журнала действий по параметрам запроса. Пока грузится страница с новыми параметрами,
 * на экране остаются прежние строки (`keepPreviousData`).
 */
export function actionJournalQuery(apiQuery: string) {
  return queryOptions({
    queryKey: ['action-journal', apiQuery],
    queryFn: ({ signal }) =>
      apiRequest(`/api/operator/audit?${apiQuery}`, { schema: auditListSchema, signal }),
    placeholderData: keepPreviousData,
    ...polling,
  });
}

/** Авторы для фильтра. Учётные записи в приложении не меняются: без опроса. */
export const auditActorsQuery = queryOptions({
  queryKey: ['audit-actors'],
  queryFn: ({ signal }) =>
    apiRequest('/api/operator/audit/actors', { schema: auditActorListSchema, signal }),
  staleTime: Infinity,
});
