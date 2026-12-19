import { operatorTaskCardSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api';

/** Карточка задания оператора. Опрос раз в 5 с, пока вкладка видна; после ошибки — нет. */
export function operatorTaskCardQuery(number: number) {
  return queryOptions({
    queryKey: ['operator-task', number],
    queryFn: ({ signal }) =>
      apiRequest(`/api/operator/tasks/${number}`, { schema: operatorTaskCardSchema, signal }),
    refetchInterval: (query) => (query.state.status === 'error' ? false : 5_000),
  });
}
