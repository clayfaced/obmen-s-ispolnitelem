import { operatorQueueSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api';

/** Очередь оператора. Опрос раз в 5 с, пока вкладка видна; после ошибки — нет, до «Повторить». */
export const operatorQueueQuery = queryOptions({
  queryKey: ['operator-queue'],
  queryFn: ({ signal }) =>
    apiRequest('/api/operator/queue', { schema: operatorQueueSchema, signal }),
  refetchInterval: (query) => (query.state.status === 'error' ? false : 5_000),
});
