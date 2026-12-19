import { initiatorListSchema, operatorTaskListSchema } from '@obmen/contracts';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api';

/**
 * Страница «Всех заданий» по параметрам запроса. Пока грузится страница с новыми параметрами,
 * на экране остаются прежние строки (`keepPreviousData`), поэтому опрос не мигает. Опрос раз
 * в 5 с, пока вкладка видна; после ошибки — нет, до «Повторить».
 */
export function operatorTasksQuery(apiQuery: string) {
  return queryOptions({
    queryKey: ['operator-tasks', apiQuery],
    queryFn: ({ signal }) =>
      apiRequest(`/api/operator/tasks?${apiQuery}`, { schema: operatorTaskListSchema, signal }),
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (query.state.status === 'error' ? false : 5_000),
  });
}

/** Инициаторы для фильтра. Учётные записи в приложении не меняются: без опроса. */
export const initiatorsQuery = queryOptions({
  queryKey: ['operator-initiators'],
  queryFn: ({ signal }) =>
    apiRequest('/api/operator/initiators', { schema: initiatorListSchema, signal }),
  staleTime: Infinity,
});
