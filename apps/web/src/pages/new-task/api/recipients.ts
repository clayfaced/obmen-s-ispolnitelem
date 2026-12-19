import { recipientListSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api';

/** Поиск в справочнике получателей по названию; пустая строка — весь справочник. */
export function recipientsQuery(q: string) {
  const search = q === '' ? '' : `?${new URLSearchParams({ q }).toString()}`;
  return queryOptions({
    queryKey: ['recipients', q],
    queryFn: ({ signal }) =>
      apiRequest(`/api/recipients${search}`, { schema: recipientListSchema, signal }),
    // Справочник в приложении не меняется (ADR-0015).
    staleTime: 5 * 60_000,
  });
}
