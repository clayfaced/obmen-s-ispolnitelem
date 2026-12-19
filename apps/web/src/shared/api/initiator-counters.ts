import { initiatorCountersSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from './client';

/**
 * Счётчики инициатора: «Требуют моего действия». Их показывают навигация и «Мои задания».
 * Опрос раз в 5 с, пока вкладка видна.
 */
export const initiatorCountersQuery = queryOptions({
  queryKey: ['initiator-counters'],
  queryFn: ({ signal }) =>
    apiRequest('/api/initiator/counters', { schema: initiatorCountersSchema, signal }),
  refetchInterval: 5_000,
});
