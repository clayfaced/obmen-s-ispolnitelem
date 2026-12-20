import { reconciliationRunSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from './client';
import { polling } from './polling';

/**
 * Запуск сверки: итоги по категориям и несовпадения. Его читает страница запуска, а запуск
 * сверки кладёт в кэш ответ, чтобы страница открылась сразу.
 */
export function reconciliationRunQuery(id: string) {
  return queryOptions({
    queryKey: ['reconciliation-run', id],
    queryFn: ({ signal }) =>
      apiRequest(`/api/operator/reconciliations/${encodeURIComponent(id)}`, {
        schema: reconciliationRunSchema,
        signal,
      }),
    ...polling,
  });
}
