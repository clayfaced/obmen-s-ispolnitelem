import { TASK_STATUS_LABELS, type TaskStatus } from '@obmen/contracts';
import { Badge, type badgeVariants } from '@/shared/ui/badge';
import type { VariantProps } from 'class-variance-authority';

/**
 * Отметка статуса (ADR-0004): «Передаётся» и «Принято исполнителем» нейтральные,
 * «Выполнено» зелёное, «Отклонено» красное, «Закрыто без подтверждения» серое.
 */
const STATUS_VARIANTS: Record<TaskStatus, VariantProps<typeof badgeVariants>['variant']> = {
  sending: 'outline',
  accepted: 'outline',
  done: 'success',
  rejected: 'destructive',
  closed: 'secondary',
};

/** Подпись — из `TASK_STATUS_LABELS` контрактов, той же, что у фильтра по статусу. */
export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  return <Badge variant={STATUS_VARIANTS[status]}>{TASK_STATUS_LABELS[status]}</Badge>;
}
