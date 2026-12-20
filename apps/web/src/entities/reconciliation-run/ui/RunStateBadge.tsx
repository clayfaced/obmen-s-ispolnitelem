import type { ReconciliationRunSummary, ReconciliationState } from '@obmen/contracts';
import type { VariantProps } from 'class-variance-authority';
import { Badge, type badgeVariants } from '@/shared/ui/badge';

/**
 * Отметка состояния запуска: завершённая сверка — тихая, идущая — нейтральная, не завершённая
 * и прерванная — красные: итогов у них нет или они неполные.
 */
const STATE_VARIANTS: Record<ReconciliationState, VariantProps<typeof badgeVariants>['variant']> = {
  running: 'secondary',
  completed: 'outline',
  failed: 'destructive',
  interrupted: 'destructive',
};

/** Состояние запуска сверки — на его странице и в истории запусков. */
export function RunStateBadge({
  run,
}: {
  run: Pick<ReconciliationRunSummary, 'state' | 'stateLabel'>;
}) {
  return <Badge variant={STATE_VARIANTS[run.state]}>{run.stateLabel}</Badge>;
}
