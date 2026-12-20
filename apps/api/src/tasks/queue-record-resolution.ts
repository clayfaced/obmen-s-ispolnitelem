import type { ResolvedQueueRecord } from '@obmen/contracts';
import type { Kysely, NotNull } from 'kysely';
import type { DB } from '../db/schema.generated.js';
import { ApiError } from '../http/api-error.js';
import { QUEUE_REASON_LABELS } from '../rules/index.js';
import { RUN_REF_COLUMNS, runRefOf } from './reconciliation-run-ref.js';

/** Разбор записи очереди: кто, когда и с каким комментарием. */
export interface RecordResolution {
  operatorId: number;
  at: Date;
  comment: string;
}

/**
 * Блокирует запись очереди до конца транзакции и проверяет, что она не разобрана. Уже
 * разобранная — `422 action_unavailable`: кто-то отметил её раньше.
 */
export async function lockOpenRecord(trx: Kysely<DB>, id: string): Promise<void> {
  const locked = await trx
    .selectFrom('queue_records')
    .select(['resolved_by'])
    .where('id', '=', id)
    .forUpdate()
    .executeTakeFirstOrThrow();
  if (locked.resolved_by === null) return;
  const resolver = await trx
    .selectFrom('users')
    .select('display_name')
    .where('id', '=', locked.resolved_by)
    .executeTakeFirstOrThrow();
  throw new ApiError(
    422,
    'action_unavailable',
    `Эту запись уже отметили разобранной: ${resolver.display_name}.`,
  );
}

/** Отмечает запись разобранной. Вызывать после {@link lockOpenRecord} в той же транзакции. */
export async function markRecordResolved(
  trx: Kysely<DB>,
  id: string,
  { operatorId, at, comment }: RecordResolution,
): Promise<void> {
  await trx
    .updateTable('queue_records')
    .set({ resolved_by: operatorId, resolved_at: at, resolution_comment: comment })
    .where('id', '=', id)
    .execute();
}

/** Разобранная запись очереди с тем, кто её разобрал. */
export async function readResolvedRecord(db: Kysely<DB>, id: string): Promise<ResolvedQueueRecord> {
  const row = await db
    .selectFrom('queue_records as q')
    .innerJoin('users as u', 'u.id', 'q.resolved_by')
    .leftJoin('reconciliation_runs as run', 'run.id', 'q.reconciliation_run_id')
    .leftJoin('users as starter', 'starter.id', 'run.started_by')
    .select([
      ...RUN_REF_COLUMNS,
      'q.id',
      'q.kind',
      'q.task_number',
      'q.operation_key',
      'q.critical',
      'q.summary',
      'q.description',
      'q.created_at',
      'q.resolved_at',
      'q.resolution_comment',
      'u.id as resolver_id',
      'u.display_name as resolver_name',
    ])
    .where('q.id', '=', id)
    // У разобранной записи время и комментарий разбора заполнены вместе с автором (ограничение БД).
    .$narrowType<{ resolved_at: NotNull; resolution_comment: NotNull }>()
    .executeTakeFirstOrThrow();
  return {
    id: row.id,
    kind: row.kind,
    kindLabel: QUEUE_REASON_LABELS[row.kind],
    critical: row.critical,
    summary: row.summary,
    description: row.description,
    createdAt: row.created_at.toISOString(),
    reconciliationRun: runRefOf(row),
    taskNumber: row.task_number,
    operationKey: row.operation_key,
    resolution: {
      by: { id: row.resolver_id, name: row.resolver_name },
      at: row.resolved_at.toISOString(),
      comment: row.resolution_comment,
    },
  };
}
