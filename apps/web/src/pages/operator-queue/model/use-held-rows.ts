import { useCallback, useMemo, useState } from 'react';
import type { QueueRow } from '@/entities/queue-reason';

/** Строка на экране очереди. */
export interface ShownRow extends QueueRow {
  /**
   * Задание ушло из этой причины само, пока указатель был над таблицей: строка остаётся
   * на месте приглушённой и уходит, когда указатель уберут.
   */
  departed: boolean;
}

/**
 * Очередь, которая не прыгает под указателем (находка F7 этапа 6). Пока указатель над таблицей
 * (`hold`), набор и порядок строк те же, что в момент наведения: данные строк обновляются,
 * ушедшие строки остаются приглушёнными, новые ждут. `release` показывает очередь как есть.
 * `rows` — все строки очереди, без фильтра причины и поиска: они применяются поверх.
 */
export function useHeldRows(rows: readonly QueueRow[]) {
  const [held, setHeld] = useState<readonly QueueRow[] | null>(null);

  const shown = useMemo<ShownRow[]>(() => {
    if (held === null) return rows.map((row) => ({ ...row, departed: false }));
    const fresh = new Map(rows.map((row) => [row.key, row]));
    return held.map((row) => {
      const now = fresh.get(row.key);
      return now === undefined ? { ...row, departed: true } : { ...now, departed: false };
    });
  }, [rows, held]);

  const hold = useCallback(() => setHeld((current) => current ?? rows), [rows]);
  const release = useCallback(() => setHeld(null), []);

  return { rows: shown, hold, release };
}
