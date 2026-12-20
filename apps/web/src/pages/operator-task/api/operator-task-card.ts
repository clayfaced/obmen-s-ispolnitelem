import { operatorTaskCardSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest, polling } from '@/shared/api';

/** Карточка задания оператора. */
export function operatorTaskCardQuery(number: number) {
  return queryOptions({
    queryKey: ['operator-task', number],
    queryFn: ({ signal }) =>
      apiRequest(`/api/operator/tasks/${number}`, { schema: operatorTaskCardSchema, signal }),
    ...polling,
  });
}
