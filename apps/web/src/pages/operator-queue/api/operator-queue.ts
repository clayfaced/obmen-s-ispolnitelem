import { operatorQueueSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest, polling } from '@/shared/api';

/** Очередь оператора. */
export const operatorQueueQuery = queryOptions({
  queryKey: ['operator-queue'],
  queryFn: ({ signal }) =>
    apiRequest('/api/operator/queue', { schema: operatorQueueSchema, signal }),
  ...polling,
});
