import type { TaskStatus } from '@obmen/contracts';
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

export function TaskStatusBadge({ status, label }: { status: TaskStatus; label: string }) {
  return <Badge variant={STATUS_VARIANTS[status]}>{label}</Badge>;
}
