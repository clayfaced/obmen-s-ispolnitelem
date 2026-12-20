import type { OperatorTaskCard } from '@obmen/contracts';

/** Попытки задания из журнала обмена карточки оператора, по порядку. */
export function attemptsOf(card: OperatorTaskCard) {
  return card.journal.flatMap((entry) => (entry.type === 'attempt' ? [entry] : []));
}
