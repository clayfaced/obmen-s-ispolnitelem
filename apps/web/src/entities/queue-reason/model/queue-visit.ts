import { QUEUE_REASONS, type QueueReason } from '@obmen/contracts';
import { routes } from '@/shared/config/routes';

/**
 * Карточка открыта из очереди: с какими параметрами была очередь (причина, поиск, сортировка)
 * и в какой причине стояла строка. Лежит в `state` перехода из очереди в карточку и переходит
 * дальше по «Следующее: № …».
 */
export interface QueueVisit {
  /** Параметры адреса очереди: `?reason=…&q=…`, пустая строка — без них. */
  search: string;
  reason: QueueReason;
}

/**
 * Состояние перехода из карточки обратно в очередь: вернуть прокрутку, где она была,
 * и фокус на строку задания, из которого вернулись.
 */
export interface QueueReturn {
  restoreScroll: true;
  /** Ключ строки ({@link queueRowKey}). */
  rowKey: string;
}

/** {@link QueueVisit} из `location.state`; другое состояние или его нет — `null`. */
export function readQueueVisit(state: unknown): QueueVisit | null {
  if (typeof state !== 'object' || state === null) return null;
  const { search, reason } = state as Partial<Record<keyof QueueVisit, unknown>>;
  if (typeof search !== 'string' || !QUEUE_REASONS.includes(reason as QueueReason)) return null;
  return { search, reason: reason as QueueReason };
}

/** {@link QueueReturn} из `location.state`: так в очередь ведёт «назад» карточки. */
export function readQueueReturn(state: unknown): QueueReturn | null {
  if (typeof state !== 'object' || state === null) return null;
  const { restoreScroll, rowKey } = state as Partial<Record<keyof QueueReturn, unknown>>;
  return restoreScroll === true && typeof rowKey === 'string' ? { restoreScroll, rowKey } : null;
}

/** Куда ведёт «назад» карточки: в очередь с теми же параметрами или в очередь без них. */
export function queueReturnPath(visit: QueueVisit | null): string {
  return `${routes.operator.queue}${visit?.search ?? ''}`;
}
