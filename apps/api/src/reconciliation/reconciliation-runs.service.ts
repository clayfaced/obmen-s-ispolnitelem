import { Inject, Injectable } from '@nestjs/common';
import {
  EXECUTOR_OPERATION_STATE_LABELS,
  RECONCILIATION_CATEGORY_LABELS,
  RECONCILIATION_INTERRUPTED_AFTER_MINUTES,
  RECONCILIATION_STATE_LABELS,
  type ReconciliationRun,
  type ReconciliationRunList,
  type ReconciliationRunListQuery,
  type ReconciliationState,
  TASK_STATUS_LABELS,
  TECH_STATE_LABELS,
} from '@obmen/contracts';
import { type ExpressionBuilder, type Kysely, type Selectable, sql } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB, ReconciliationRuns } from '../db/schema.generated.js';
import { ApiError } from '../http/api-error.js';
import { DISCREPANCY_CATEGORIES } from '../rules/index.js';
import { pageOf } from '../tasks/task-list-query.js';
import type { StoredExecutorOperation, StoredTaskSnapshot } from './reconciliation-snapshots.js';

/** Строка запуска с автором и признаком «прерван». */
type RunRow = Pick<
  Selectable<ReconciliationRuns>,
  | 'id'
  | 'started_at'
  | 'finished_at'
  | 'period_from'
  | 'period_to'
  | 'state'
  | 'error'
  | 'task_count'
  | 'operation_count'
  | 'totals'
> & { started_by_id: number; started_by_name: string; interrupted: boolean };

/**
 * Запуски сверки (ADR-0009, ADR-0014): история и страница запуска — итоги по категориям
 * и несовпадения с разбором каждого расхождения.
 */
@Injectable()
export class ReconciliationRunsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /**
   * История: запуски, новые первыми, — кто, когда, за какой период, итоги, сколько расхождений
   * запуск нашёл и сколько из них ещё не разобрано. Страница и `total` — одним снимком.
   */
  list(query: ReconciliationRunListQuery): Promise<ReconciliationRunList> {
    const { limit, offset } = pageOf(query);
    return this.db
      .transaction()
      .setIsolationLevel('repeatable read')
      .setAccessMode('read only')
      .execute(async (trx) => {
        const { count } = await trx
          .selectFrom('reconciliation_runs')
          .select((eb) => eb.fn.countAll<string>().as('count'))
          .executeTakeFirstOrThrow();
        const rows = await runs(trx)
          .select((eb) => [discrepancyCount(eb, false), discrepancyCount(eb, true)])
          .orderBy('r.started_at', 'desc')
          .orderBy('r.id', 'desc')
          .limit(limit)
          .offset(offset)
          .execute();
        return {
          items: rows.map((row) => ({
            ...runView(row),
            discrepancies: Number(row.discrepancies),
            unresolved: Number(row.unresolved),
          })),
          total: Number(count),
          page: query.page,
          size: query.size,
        };
      });
  }

  /**
   * Запуск и его несовпадения — одним снимком: критические первыми, затем по категориям.
   * Запуск, который «идёт» дольше {@link RECONCILIATION_INTERRUPTED_AFTER_MINUTES} минут,
   * показывается прерванным: его процесс остановился, не закончив сверку.
   */
  run(id: string): Promise<ReconciliationRun> {
    return this.db
      .transaction()
      .setIsolationLevel('repeatable read')
      .setAccessMode('read only')
      .execute(async (trx) => {
        const run = await runs(trx).where('r.id', '=', id).executeTakeFirst();
        if (run === undefined) throw ApiError.notFound('Запуск сверки не найден');

        const mismatches = await trx
          .selectFrom('reconciliation_mismatches as m')
          .leftJoin('queue_records as q', 'q.id', 'm.queue_record_id')
          .leftJoin('users as resolver', 'resolver.id', 'q.resolved_by')
          .leftJoin('tasks as t', 't.number', 'm.task_number')
          .selectAll('m')
          .select([
            'q.resolved_at',
            'q.resolution_comment',
            'resolver.id as resolver_id',
            'resolver.display_name as resolver_name',
            't.version as task_version',
          ])
          .where('m.run_id', '=', id)
          .orderBy('m.critical', 'desc')
          .orderBy('m.category')
          .orderBy('m.id')
          .execute();

        return {
          ...runView(run),
          mismatches: mismatches.map((row) => {
            const ours = row.ours as StoredTaskSnapshot | null;
            const theirs = row.theirs as StoredExecutorOperation['view'] | null;
            if (row.category === 'match') throw new Error('Совпадение не хранится в несовпадениях');
            return {
              id: row.id,
              category: row.category,
              categoryLabel: RECONCILIATION_CATEGORY_LABELS[row.category],
              critical: row.critical,
              operationKey: row.operation_key,
              taskNumber: row.task_number,
              summary: row.summary,
              description: row.description,
              ours:
                ours === null
                  ? null
                  : {
                      ...ours,
                      statusLabel: TASK_STATUS_LABELS[ours.status],
                      techStateLabel: TECH_STATE_LABELS[ours.techState],
                    },
              theirs:
                theirs === null
                  ? null
                  : { ...theirs, stateLabel: EXECUTOR_OPERATION_STATE_LABELS[theirs.state] },
              record:
                row.queue_record_id === null
                  ? null
                  : {
                      id: row.queue_record_id,
                      resolution:
                        row.resolved_at === null || row.resolver_id === null
                          ? null
                          : {
                              by: { id: row.resolver_id, name: row.resolver_name ?? '' },
                              at: row.resolved_at.toISOString(),
                              comment: row.resolution_comment ?? '',
                            },
                    },
              taskVersion: row.task_version,
            };
          }),
        };
      });
  }
}

/** Запуски с автором; «прерван» — идёт дольше {@link RECONCILIATION_INTERRUPTED_AFTER_MINUTES} минут. */
function runs(db: Kysely<DB>) {
  return db
    .selectFrom('reconciliation_runs as r')
    .innerJoin('users as u', 'u.id', 'r.started_by')
    .select([
      'r.id',
      'r.started_at',
      'r.finished_at',
      'r.period_from',
      'r.period_to',
      'r.state',
      'r.error',
      'r.task_count',
      'r.operation_count',
      'r.totals',
      'u.id as started_by_id',
      'u.display_name as started_by_name',
      sql<boolean>`r.state = 'running' AND r.started_at <= now() - make_interval(mins => ${RECONCILIATION_INTERRUPTED_AFTER_MINUTES})`.as(
        'interrupted',
      ),
    ]);
}

/**
 * Сколько расхождений у запуска — поставленных им в очередь или застанных в ней (`unresolved` —
 * из них ещё не разобранных). «Уже разобрано» и применённые сведения сюда не входят.
 */
function discrepancyCount(
  eb: ExpressionBuilder<DB & { r: DB['reconciliation_runs'] }, 'r'>,
  onlyUnresolved: boolean,
) {
  let query = eb
    .selectFrom('reconciliation_mismatches as m')
    .whereRef('m.run_id', '=', 'r.id')
    .where('m.category', 'in', [...DISCREPANCY_CATEGORIES]);
  if (onlyUnresolved) {
    query = query
      .innerJoin('queue_records as q', 'q.id', 'm.queue_record_id')
      .where('q.resolved_at', 'is', null);
  }
  return query
    .select((inner) => inner.fn.countAll<string>().as('count'))
    .$asScalar()
    .as(onlyUnresolved ? 'unresolved' : 'discrepancies');
}

/** Запуск без несовпадений: кто, когда, период, состояние и итоги. */
function runView(run: RunRow): Omit<ReconciliationRun, 'mismatches'> {
  const state: ReconciliationState = run.interrupted ? 'interrupted' : run.state;
  return {
    id: run.id,
    startedBy: { id: run.started_by_id, name: run.started_by_name },
    startedAt: run.started_at.toISOString(),
    finishedAt: run.finished_at?.toISOString() ?? null,
    from: run.period_from.toISOString(),
    to: run.period_to.toISOString(),
    state,
    stateLabel: RECONCILIATION_STATE_LABELS[state],
    error: run.error,
    taskCount: run.task_count,
    operationCount: run.operation_count,
    totals: run.totals as ReconciliationRun['totals'],
  };
}
