import { operatorQueueSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from './client';
import { polling } from './polling';

/**
 * Очередь оператора. Её читают «Очередь оператора» и карточка задания: причина задания
 * в очереди и следующее задание той же причины.
 */
export const operatorQueueQuery = queryOptions({
  queryKey: ['operator-queue'],
  queryFn: ({ signal }) =>
    apiRequest('/api/operator/queue', { schema: operatorQueueSchema, signal }),
  ...polling,
});
