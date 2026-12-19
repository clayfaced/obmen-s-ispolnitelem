import { initiatorTaskListSchema } from '@obmen/contracts';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api';

/**
 * Страница «Моих заданий» по параметрам запроса. Пока грузится страница с новыми параметрами,
 * на экране остаются прежние строки (`keepPreviousData`), поэтому опрос не мигает. Опрос раз
 * в 5 с, пока вкладка видна; после ошибки — нет, до «Повторить».
 */
export function myTasksQuery(apiQuery: string) {
  return queryOptions({
    queryKey: ['initiator-tasks', apiQuery],
    queryFn: ({ signal }) =>
      apiRequest(`/api/initiator/tasks?${apiQuery}`, { schema: initiatorTaskListSchema, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (query.state.status === 'error' ? false : 5_000),
  });
}
