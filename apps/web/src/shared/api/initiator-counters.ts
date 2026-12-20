import { initiatorCountersSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from './client';
import { polling } from './polling';

/** Счётчики инициатора: «Требуют моего действия». Их показывают навигация и «Мои задания». */
export const initiatorCountersQuery = queryOptions({
  queryKey: ['initiator-counters'],
  queryFn: ({ signal }) =>
    apiRequest('/api/initiator/counters', { schema: initiatorCountersSchema, signal }),
  ...polling,
});
