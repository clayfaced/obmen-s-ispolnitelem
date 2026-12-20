import type { OperatorTaskCard } from '@obmen/contracts';
import type { RoutedTaskAction } from '../api/task-action';

/**
 * Что сказать оператору, когда действие выполнено: одной строкой, по новой карточке из ответа.
 * Её показывают и карточка, и строка очереди (F8).
 */
export const ACTION_DONE_TEXT: Record<RoutedTaskAction, (card: OperatorTaskCard) => string> = {
  // Если попытка в пути, вторая не запускается: следующая уйдёт после её исхода (ADR-0020).
  retry_now: (card) =>
    card.exchangeInProgress ? 'Попытка уйдёт после исхода текущей' : 'Попытка уйдёт сразу',
};
