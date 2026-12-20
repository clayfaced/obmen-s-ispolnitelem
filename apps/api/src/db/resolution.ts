import type { Resolution } from '@obmen/contracts';

/**
 * Разбор оператором в строке запроса — записи очереди или сообщения исполнителя: время и
 * комментарий разбора, автор присоединён как `resolver`:
 *
 * ```ts
 * .leftJoin('users as u', 'u.id', 'x.resolved_by')
 * .select(['x.resolved_at', 'x.resolution_comment', 'u.id as resolver_id', 'u.display_name as resolver_name'])
 * ```
 */
export interface ResolutionRow {
  resolved_at: Date | null;
  resolution_comment: string | null;
  resolver_id: number | null;
  resolver_name: string | null;
}

/** Разбор из строки; `null` — ещё не разобрано. */
export function resolutionOf(row: ResolutionRow): Resolution | null {
  if (row.resolved_at === null || row.resolver_id === null) return null;
  return {
    by: { id: row.resolver_id, name: row.resolver_name ?? '' },
    at: row.resolved_at.toISOString(),
    comment: row.resolution_comment ?? '',
  };
}
