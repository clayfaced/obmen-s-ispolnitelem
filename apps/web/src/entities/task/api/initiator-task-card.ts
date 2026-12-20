import { initiatorTaskCardSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest, POLL_INTERVAL_MS, polling } from '@/shared/api';

/**
 * Карточка задания инициатора. Данные моложе периода опроса считаются свежими: карточка,
 * которую вернуло создание задания, показывается сразу и обновляется со следующим опросом.
 */
export function initiatorTaskCardQuery(number: number) {
  return queryOptions({
    queryKey: ['initiator-task', number],
    queryFn: ({ signal }) =>
      apiRequest(`/api/initiator/tasks/${number}`, { schema: initiatorTaskCardSchema, signal }),
    staleTime: POLL_INTERVAL_MS,
    ...polling,
  });
}
