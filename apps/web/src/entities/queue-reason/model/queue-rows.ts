import type { OperatorQueue, QueueItem, QueueReason } from '@obmen/contracts';
import { QUEUE_REASON_ORDER } from './queue-reasons';

/** Элемент очереди вместе с его причиной: строка таблицы очереди. */
export interface QueueRow {
  /** {@link queueRowKey} */
  key: string;
  reason: QueueReason;
  /** Подпись причины от API. */
  reasonLabel: string;
  item: QueueItem;
}

/** Ключ строки очереди: причина и задание или, у расхождения без задания, ключ операции. */
export function queueRowKey(
  reason: QueueReason,
  item: { operationKey: string; task: { number: number } | null },
): string {
  return `${reason}:${item.task?.number ?? item.operationKey}`;
}

/**
 * Строки очереди: причины по {@link QUEUE_REASON_ORDER}, внутри причины — как отдал API,
 * старые первыми. Задание в двух причинах даёт две строки. `reason` — строки одной причины.
 */
export function queueRows(queue: OperatorQueue, reason: QueueReason | null = null): QueueRow[] {
  return QUEUE_REASON_ORDER.filter((key) => reason === null || key === reason).flatMap((key) => {
    const group = queue.groups.find((candidate) => candidate.reason === key);
    if (group === undefined) return [];
    return group.items.map((item) => ({
      key: queueRowKey(key, item),
      reason: key,
      reasonLabel: group.label,
      item,
    }));
  });
}
