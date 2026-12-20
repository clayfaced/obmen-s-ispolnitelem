import type { QueueRow } from '@/entities/queue-reason';
import { operatorTaskPath, reconciliationRecordPath } from '@/shared/config/routes';

/**
 * Куда ведёт строка очереди: в карточку задания, а у расхождения по операции, которой у нас
 * нет, — к его разбору на странице запуска сверки, которая его нашла. `null` — вести некуда.
 */
export function rowPath(row: QueueRow): string | null {
  if (row.item.task !== null) return operatorTaskPath(row.item.task.number);
  for (const record of row.item.records) {
    if (record.reconciliationRun !== null) {
      return reconciliationRecordPath(record.reconciliationRun.id, record.id);
    }
  }
  return null;
}
