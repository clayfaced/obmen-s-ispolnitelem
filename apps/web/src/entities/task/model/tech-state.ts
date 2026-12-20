import type { TechState } from '@obmen/contracts';

/**
 * Технические состояния — события: результат или отказ пришли, задание сняли с контроля в какой-то
 * момент. Остальные длятся: задание ждёт попытки, результата, действия оператора.
 */
const EVENT_TECH_STATES: ReadonlySet<TechState> = new Set([
  'result_received',
  'rejection_received',
  'closed_without_receipt',
  'closed_with_receipt',
]);

/**
 * Техническое состояние наступило событием, а не длится: его момент — «в 15:29», а не «с 18:08».
 */
export function isEventTechState(state: TechState): boolean {
  return EVENT_TECH_STATES.has(state);
}
