import type { TechState } from '@obmen/contracts';
import { Moment } from '@/shared/ui/moment';
import { isEventTechState } from '../model/tech-state';

/** Момент технического состояния с нужным предлогом: «в 15:29» у события, «с 18:08» у ожидания. */
export function TechStateMoment({ state, since }: { state: TechState; since: string }) {
  return isEventTechState(state) ? <Moment at={since} /> : <Moment since={since} />;
}
