import type { ReconciliationRunRef } from '@obmen/contracts';

/**
 * Ссылка на запуск сверки и того, кто его начал (ADR-0014), — столбцы запроса, в котором запуск
 * присоединён как `run`, а его автор как `starter`:
 *
 * ```ts
 * .leftJoin('reconciliation_runs as run', 'run.id', 'x.reconciliation_run_id')
 * .leftJoin('users as starter', 'starter.id', 'run.started_by')
 * .select([...RUN_REF_COLUMNS])
 * ```
 */
export const RUN_REF_COLUMNS = [
  'run.id as run_id',
  'run.started_at as run_started_at',
  'starter.id as run_starter_id',
  'starter.display_name as run_starter_name',
] as const;

/** Строка с {@link RUN_REF_COLUMNS}. */
export interface RunRefRow {
  run_id: string | null;
  run_started_at: Date | null;
  run_starter_id: number | null;
  run_starter_name: string | null;
}

/** Ссылка на запуск из строки; `null` — запуска нет. */
export function runRefOf(row: RunRefRow): ReconciliationRunRef | null {
  if (row.run_id === null || row.run_started_at === null || row.run_starter_id === null) {
    return null;
  }
  return {
    id: row.run_id,
    startedBy: { id: row.run_starter_id, name: row.run_starter_name ?? '' },
    startedAt: row.run_started_at.toISOString(),
  };
}
