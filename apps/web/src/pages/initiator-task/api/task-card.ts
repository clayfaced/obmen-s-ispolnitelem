import { initiatorTaskCardSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api';

/** Карточка задания инициатора. Опрос раз в 5 с, пока вкладка видна; после ошибки — нет. */
export function taskCardQuery(number: number) {
  return queryOptions({
    queryKey: ['initiator-task', number],
    queryFn: ({ signal }) =>
      apiRequest(`/api/initiator/tasks/${number}`, { schema: initiatorTaskCardSchema, signal }),
    refetchInterval: (query) => (query.state.status === 'error' ? false : 5_000),
  });
}
