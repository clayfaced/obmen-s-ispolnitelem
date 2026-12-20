import { completionReportSchema } from '@obmen/contracts';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiRequest, polling } from '@/shared/api';

/**
 * Отчёт о выполнении за период: все строки и итог одним ответом — из него же собирается CSV.
 * Пока грузится отчёт за новый период, на экране остаётся прежний (`keepPreviousData`).
 */
export function completionReportQuery(apiQuery: string) {
  return queryOptions({
    queryKey: ['initiator-report', apiQuery],
    queryFn: ({ signal }) =>
      apiRequest(`/api/initiator/report?${apiQuery}`, { schema: completionReportSchema, signal }),
    placeholderData: keepPreviousData,
    ...polling,
  });
}
