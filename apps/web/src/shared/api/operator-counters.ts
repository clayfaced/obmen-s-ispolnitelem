import { operatorCountersSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from './client';

/**
 * Счётчики оператора: очередь по причинам и неразобранные сообщения. Их показывают навигация
 * и «Очередь оператора». Опрос раз в 5 с, пока вкладка видна.
 */
export const operatorCountersQuery = queryOptions({
  queryKey: ['operator-counters'],
  queryFn: ({ signal }) =>
    apiRequest('/api/operator/counters', { schema: operatorCountersSchema, signal }),
  refetchInterval: 5_000,
});
