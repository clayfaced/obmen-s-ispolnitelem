import { TASK_STATUS_LABELS, type TaskStatus } from '@obmen/contracts';
import { Badge } from '@/shared/ui/badge';
import { TASK_STATUS_VISUAL } from './task-status-visual';

/**
 * Отметка статуса (ADR-0004), цвет — из {@link TASK_STATUS_VISUAL}. Подпись — из
 * `TASK_STATUS_LABELS` контрактов, той же, что у фильтра по статусу.
 */
export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return <Badge variant={TASK_STATUS_VISUAL[status].badge}>{TASK_STATUS_LABELS[status]}</Badge>;
}
