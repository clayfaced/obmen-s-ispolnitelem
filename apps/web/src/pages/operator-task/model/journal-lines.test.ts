import type { JournalEntry } from '@obmen/contracts';
import { describe, expect, it } from 'vitest';
import { journalLines } from './journal-lines';

/** Попытка Системы с временным сбоем: такие идут серией, пока исполнитель недоступен. */
function failedAttempt(attemptNumber: number): JournalEntry {
  const at = new Date(Date.UTC(2026, 11, 20, 9, 0, attemptNumber * 5)).toISOString();
  return {
    type: 'attempt',
    at,
    id: `00000000-0000-4000-8000-${String(attemptNumber).padStart(12, '0')}`,
    attemptNumber,
    trigger: 'system',
    triggerLabel: 'Автоповтор',
    expiresAt: at,
    outcome: 'temporary_failure',
    outcomeLabel: 'временный сбой',
    outcomeAt: at,
    failureDetail: 'HTTP 503',
    unparsedResponse: null,
  };
}

function attempts(count: number): JournalEntry[] {
  return Array.from({ length: count }, (_, index) => failedAttempt(index + 1));
}

describe('Строки журнала обмена', () => {
  it('серия сбоев остаётся той же строкой, когда приходит новая попытка', () => {
    const [before] = journalLines(attempts(3));
    const [after] = journalLines(attempts(4));

    expect(before).toMatchObject({ kind: 'series', label: 'Попытки № 1–3: временный сбой' });
    expect(after).toMatchObject({ kind: 'series', label: 'Попытки № 1–4: временный сбой' });
    // По ключу строки интерфейс узнаёт серию между опросами: новый ключ свернул бы раскрытую серию.
    expect(after?.key).toBe(before?.key);
  });
});
