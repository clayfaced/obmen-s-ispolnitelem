import { operatorTaskCardSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from './client';
import { polling } from './polling';

/**
 * Карточка задания оператора. Её читает карточка, а действия оператора кладут в кэш новую
 * карточку из ответа — и из карточки, и из строки очереди.
 */
export function operatorTaskCardQuery(number: number) {
  return queryOptions({
    queryKey: ['operator-task', number],
    queryFn: ({ signal }) =>
      apiRequest(`/api/operator/tasks/${number}`, { schema: operatorTaskCardSchema, signal }),
    ...polling,
  });
}
