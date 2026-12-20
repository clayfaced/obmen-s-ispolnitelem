import { reconciliationRunListSchema } from '@obmen/contracts';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiRequest, polling } from '@/shared/api';

/** Ключ всех страниц истории: после нового запуска они перечитываются. */
export const RECONCILIATION_RUNS_KEY = ['reconciliation-runs'] as const;

/**
 * Страница истории сверки, новые запуски первыми. Пока грузится другая страница, на экране
 * остаются прежние строки (`keepPreviousData`).
 */
export function reconciliationRunsQuery(apiQuery: string) {
  return queryOptions({
    queryKey: [...RECONCILIATION_RUNS_KEY, apiQuery],
    queryFn: ({ signal }) =>
      apiRequest(`/api/operator/reconciliations?${apiQuery}`, {
        schema: reconciliationRunListSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
    ...polling,
  });
}
