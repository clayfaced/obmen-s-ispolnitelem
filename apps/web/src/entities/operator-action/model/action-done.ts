import type { OperatorTaskCard } from '@obmen/contracts';
import type { RoutedTaskAction } from '../api/task-action';

/**
 * Что сказать оператору, когда действие выполнено: одной строкой, по новой карточке из ответа.
 * Её показывают и карточка, и строка очереди (F8). Итог «Запросить состояние» присылает сервер.
 */
export const ACTION_DONE_TEXT: Record<
  Exclude<RoutedTaskAction, 'query_state'>,
  (card: OperatorTaskCard) => string
> = {
  // Если попытка в пути, вторая не запускается: следующая уйдёт после её исхода (ADR-0020).
  retry_now: (card) =>
    card.exchangeInProgress ? 'Попытка уйдёт после исхода текущей' : 'Попытка уйдёт сразу',
  consider_done: () => 'Задание закрыто без подтверждения',
  // Без квитанции сразу уходит попытка, с квитанцией — запрос состояния (ADR-0016).
  resume: (card) =>
    card.nextAction?.kind === 'status_query'
      ? 'Запрос состояния уйдёт сразу'
      : 'Попытка уйдёт сразу',
};
