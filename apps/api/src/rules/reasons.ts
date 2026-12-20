import { addSeconds, type RuleContext } from './decision.js';
import {
  type OperatorActionKind,
  type RuleThresholds,
  STATE_REASONS,
  type StateReason,
  type TaskRules,
  type TechState,
} from './model.js';
import { techStateOf } from './status.js';

export interface StateReasonEntry {
  reason: StateReason;
  /** С какого момента задание в этой причине. */
  since: Date;
}

/**
 * Причина из состояния: в каком техническом состоянии и через сколько секунд в нём она наступает,
 * и какое действие снимает её чаще всего — оно стоит прямо в строке очереди.
 */
export interface StateReasonRule {
  techState: TechState;
  afterSeconds: (thresholds: RuleThresholds) => number;
  quickAction: Extract<OperatorActionKind, 'retry_now' | 'query_state'>;
}

/**
 * Соответствие причин очереди техническим состояниям и порогам (ADR-0016). По нему считает
 * `stateReasons`, и по нему же строит условие запрос очереди (ADR-0021).
 */
export const STATE_REASON_RULES: Record<StateReason, StateReasonRule> = {
  slow_delivery: {
    techState: 'awaiting_attempt',
    afterSeconds: (thresholds) => thresholds.slowDeliveryAfterSeconds,
    quickAction: 'retry_now',
  },
  no_result: {
    techState: 'awaiting_result',
    afterSeconds: (thresholds) => thresholds.noResultAfterSeconds,
    quickAction: 'query_state',
  },
  format_error: {
    techState: 'stopped_format_error',
    afterSeconds: () => 0,
    quickAction: 'retry_now',
  },
};

/**
 * Причины очереди, которые вычисляются из технического состояния, момента его начала и порогов
 * (ADR-0016). Уходят сами, когда сменилось техническое состояние. Граница включительно.
 * Причины-записи («Противоречивые сведения», «Сведения после закрытия», «Расхождение по
 * сверке») ведёт модуль.
 */
export function stateReasons(task: TaskRules, ctx: RuleContext): StateReasonEntry[] {
  const techState = techStateOf(task);
  return STATE_REASONS.flatMap((reason) => {
    const rule = STATE_REASON_RULES[reason];
    if (rule.techState !== techState) return [];
    const since = addSeconds(task.techStateSince, rule.afterSeconds(ctx.thresholds));
    return ctx.now.getTime() >= since.getTime() ? [{ reason, since }] : [];
  });
}
