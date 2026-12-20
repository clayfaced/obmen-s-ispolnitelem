import { operatorCountersSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from './client';
import { polling } from './polling';

/**
 * Счётчики оператора: очередь по причинам и неразобранные сообщения. Их показывают навигация
 * и «Очередь оператора».
 */
export const operatorCountersQuery = queryOptions({
  queryKey: ['operator-counters'],
  queryFn: ({ signal }) =>
    apiRequest('/api/operator/counters', { schema: operatorCountersSchema, signal }),
  ...polling,
});
