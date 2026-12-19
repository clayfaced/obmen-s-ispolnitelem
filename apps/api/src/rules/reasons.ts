import { addSeconds, type RuleContext } from './decision.js';
import type { StateReason, TaskRules } from './model.js';
import { techStateOf } from './status.js';

export interface StateReasonEntry {
  reason: StateReason;
  /** С какого момента задание в этой причине. */
  since: Date;
}

/**
 * Причины очереди, которые вычисляются из технического состояния, момента его начала и порогов
 * (ADR-0016). Уходят сами, когда сменилось техническое состояние. В запросе очереди то же условие
 * записано в SQL (ADR-0021). Причины-записи («Противоречивые сведения», «Сведения после закрытия»,
 * «Расхождение по сверке») ведёт модуль.
 */
export function stateReasons(task: TaskRules, ctx: RuleContext): StateReasonEntry[] {
  const { now, thresholds } = ctx;
  const reached = (seconds: number): Date | null => {
    const since = addSeconds(task.techStateSince, seconds);
    return now.getTime() >= since.getTime() ? since : null;
  };

  switch (techStateOf(task)) {
    case 'awaiting_attempt': {
      const since = reached(thresholds.slowDeliveryAfterSeconds);
      return since ? [{ reason: 'slow_delivery', since }] : [];
    }
    case 'awaiting_result': {
      const since = reached(thresholds.noResultAfterSeconds);
      return since ? [{ reason: 'no_result', since }] : [];
    }
    case 'stopped_format_error':
      return [{ reason: 'format_error', since: task.techStateSince }];
    default:
      return [];
  }
}
