import { initiatorTaskCardSchema } from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api';

/** Как часто карточка задания обновляется, пока вкладка видна. */
const CARD_REFRESH_MS = 5_000;

/**
 * Карточка задания инициатора. Опрос раз в 5 с, пока вкладка видна; после ошибки — нет.
 * Данные моложе периода опроса считаются свежими: карточка, которую вернуло создание задания,
 * показывается сразу и обновляется со следующим опросом.
 */
export function taskCardQuery(number: number) {
  return queryOptions({
    queryKey: ['initiator-task', number],
    queryFn: ({ signal }) =>
      apiRequest(`/api/initiator/tasks/${number}`, { schema: initiatorTaskCardSchema, signal }),
    staleTime: CARD_REFRESH_MS,
    refetchInterval: (query) => (query.state.status === 'error' ? false : CARD_REFRESH_MS),
  });
}
