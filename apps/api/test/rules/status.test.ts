import { describe, expect, it } from 'vitest';
import { statusOf, techStateOf, type InfoKind, type StatusInputs } from '../../src/rules/index.js';

// Таблица — ADR-0016: порядок проверки «результат → отказ → закрыто → квитанция → передаётся».
const cases: Array<[InfoKind, boolean, boolean, string, string]> = [
  // вид сведений, закрыто, ошибка формата, статус, техническое состояние
  ['none', false, false, 'sending', 'awaiting_attempt'],
  ['none', false, true, 'sending', 'stopped_format_error'],
  ['receipt', false, false, 'accepted', 'awaiting_result'],
  ['receipt', false, true, 'accepted', 'awaiting_result'],
  ['result', false, false, 'done', 'result_received'],
  ['result', false, true, 'done', 'result_received'],
  ['rejection', false, false, 'rejected', 'rejection_received'],
  ['rejection', false, true, 'rejected', 'rejection_received'],
  ['none', true, false, 'closed', 'closed_without_receipt'],
  ['none', true, true, 'closed', 'closed_without_receipt'],
  ['receipt', true, false, 'closed', 'closed_with_receipt'],
  ['receipt', true, true, 'closed', 'closed_with_receipt'],
  // Факт важнее закрытия (ADR-0008).
  ['result', true, false, 'done', 'result_received'],
  ['result', true, true, 'done', 'result_received'],
  ['rejection', true, false, 'rejected', 'rejection_received'],
  ['rejection', true, true, 'rejected', 'rejection_received'],
];

describe('статус и техническое состояние', () => {
  it.each(cases)(
    'сведения «%s», закрыто %s, ошибка формата %s → %s / %s',
    (infoKind, closed, formatStopped, status, techState) => {
      const inputs: StatusInputs = { infoKind, closed, formatStopped };
      expect(statusOf(inputs)).toBe(status);
      expect(techStateOf(inputs)).toBe(techState);
    },
  );

  it('семь технических состояний под пятью статусами', () => {
    expect(new Set(cases.map((c) => c[3])).size).toBe(5);
    expect(new Set(cases.map((c) => c[4])).size).toBe(7);
  });
});
