import { initiatorTaskListSchema } from '@obmen/contracts';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiRequest, polling } from '@/shared/api';

/**
 * Страница «Моих заданий» по параметрам запроса. Пока грузится страница с новыми параметрами,
 * на экране остаются прежние строки (`keepPreviousData`), поэтому опрос не мигает.
 */
export function myTasksQuery(apiQuery: string) {
  return queryOptions({
    queryKey: ['initiator-tasks', apiQuery],
    queryFn: ({ signal }) =>
      apiRequest(`/api/initiator/tasks?${apiQuery}`, { schema: initiatorTaskListSchema, signal }),
    placeholderData: keepPreviousData,
    ...polling,
  });
}
