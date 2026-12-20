import type { TechState } from '@obmen/contracts';
import { Moment } from '@/shared/ui/moment';

/**
 * Технические состояния — события: результат или отказ пришли, задание сняли с контроля в какой-то
 * момент. У них момент — «в 15:29» (F42). Остальные длятся («Ждёт попытки с 18:08»).
 */
const EVENT_TECH_STATES: ReadonlySet<TechState> = new Set([
  'result_received',
  'rejection_received',
  'closed_without_receipt',
  'closed_with_receipt',
]);

/** Момент технического состояния с нужным предлогом: «в 15:29» у события, «с 18:08» у ожидания. */
export function TechStateMoment({ state, since }: { state: TechState; since: string }) {
  return EVENT_TECH_STATES.has(state) ? <Moment at={since} /> : <Moment since={since} />;
}
