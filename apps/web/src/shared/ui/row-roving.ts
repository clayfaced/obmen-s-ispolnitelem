import { type KeyboardEvent, useMemo, useState } from 'react';

/**
 * Строки таблицы с клавиатуры: у таблицы одна остановка Tab — точка фокуса выбранной строки
 * (кнопка раскрытия, ссылка номера, строка журнала). Остальные строки выбираются клавишами
 * {@link rowStep}. Фокус на точке строки выбирает эту строку.
 */
export interface RowRoving {
  /** Строка, чья точка фокуса — остановка Tab таблицы. */
  tabbableId: string | null;
  select: (rowId: string) => void;
}

/**
 * Остановка Tab — у строки, на которой был фокус, пока она на экране; её больше нет (другая
 * страница, опрос) или фокуса ещё не было — у первой строки.
 */
export function useRowRoving(rowIds: readonly string[]): RowRoving {
  const [selected, setSelected] = useState<string | null>(null);
  const tabbableId =
    selected !== null && rowIds.includes(selected) ? selected : (rowIds[0] ?? null);
  return useMemo(() => ({ tabbableId, select: setSelected }), [tabbableId]);
}

/**
 * Куда переходит фокус по клавише из строки `index` из `count`: ↑/↓ и j/k — на соседнюю,
 * Home/End — на первую и последнюю; дальше края — остаётся на краю. `null` — клавиша не для строк.
 */
export function rowStep(key: string, index: number, count: number): number | null {
  const last = Math.max(0, count - 1);
  switch (key) {
    case 'ArrowDown':
    case 'j':
      return Math.min(index + 1, last);
    case 'ArrowUp':
    case 'k':
      return Math.max(index - 1, 0);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

/**
 * Обработчик клавиш контейнера строк: фокус между точками фокуса строк (`selector`) по
 * {@link rowStep}. Клавиши с Alt, Ctrl и Cmd и нажатия не на точке фокуса строки не трогает.
 */
export function moveRowFocus(event: KeyboardEvent<HTMLElement>, selector: string): void {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const { target } = event;
  if (!(target instanceof HTMLElement) || !target.matches(selector)) return;
  const targets = [...event.currentTarget.querySelectorAll<HTMLElement>(selector)];
  const next = rowStep(event.key, targets.indexOf(target), targets.length);
  if (next === null) return;
  event.preventDefault();
  targets[next]?.focus();
}
