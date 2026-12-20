import type { Status, StatusInputs, TechState } from './model.js';

/**
 * Статус задания. Порядок проверки — результат → отказ → закрыто → квитанция → передаётся,
 * поэтому факт важнее закрытия (ADR-0008, ADR-0016). То же правило записано в SQL (ADR-0021).
 */
export function statusOf(task: StatusInputs): Status {
  if (task.infoKind === 'result') return 'done';
  if (task.infoKind === 'rejection') return 'rejected';
  if (task.closed) return 'closed';
  return task.infoKind === 'receipt' ? 'accepted' : 'sending';
}

/** Техническое состояние: уточнение статуса для оператора. */
export function techStateOf(task: StatusInputs): TechState {
  switch (statusOf(task)) {
    case 'sending':
      return task.formatStopped ? 'stopped_format_error' : 'awaiting_attempt';
    case 'accepted':
      return 'awaiting_result';
    case 'done':
      return 'result_received';
    case 'rejected':
      return 'rejection_received';
    case 'closed':
      return task.infoKind === 'receipt' ? 'closed_with_receipt' : 'closed_without_receipt';
  }
}
