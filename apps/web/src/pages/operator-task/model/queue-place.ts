import type { OperatorQueue, QueueReason } from '@obmen/contracts';
import { QUEUE_REASON_META, QUEUE_REASON_ORDER } from '@/entities/queue-reason';

/** Причина, которая уходит сама, и с какого момента задание в ней (строка причины, F19). */
export interface StateReasonPlace {
  reason: QueueReason;
  label: string;
  since: string;
}

/** Где задание в очереди: причины, которые уходят сами, и следующее задание той же причины. */
export interface QueuePlace {
  stateReasons: StateReasonPlace[];
  /** «Следующее: № …» (F15); `null` — следующего нет. */
  next: { number: number; reason: QueueReason } | null;
}

/**
 * Место задания в очереди. Причина для «следующего» — та, из которой открыта карточка, иначе
 * первая причина задания в порядке очереди. Следующее — элемент после этого задания; если
 * задание из причины уже ушло (например, его разобрали) — самый старый элемент причины.
 */
export function queuePlace(
  queue: OperatorQueue | undefined,
  number: number,
  visitReason: QueueReason | null,
): QueuePlace {
  if (queue === undefined) return { stateReasons: [], next: null };
  const itemsOf = (reason: QueueReason) =>
    queue.groups.find((group) => group.reason === reason)?.items ?? [];
  const contains = (reason: QueueReason) =>
    itemsOf(reason).some((item) => item.task?.number === number);

  const stateReasons = QUEUE_REASON_ORDER.filter(
    (reason) => QUEUE_REASON_META[reason].leaving === 'self',
  ).flatMap((reason) => {
    const group = queue.groups.find((candidate) => candidate.reason === reason);
    const item = group?.items.find((candidate) => candidate.task?.number === number);
    return group === undefined || item === undefined
      ? []
      : [{ reason, label: group.label, since: item.since }];
  });

  const reason = visitReason ?? QUEUE_REASON_ORDER.find(contains) ?? null;
  if (reason === null) return { stateReasons, next: null };
  const tasks = itemsOf(reason).flatMap((item) => (item.task === null ? [] : [item.task.number]));
  const position = tasks.indexOf(number);
  const nextNumber =
    position === -1 ? tasks.find((candidate) => candidate !== number) : tasks[position + 1];
  return {
    stateReasons,
    next: nextNumber === undefined ? null : { number: nextNumber, reason },
  };
}
