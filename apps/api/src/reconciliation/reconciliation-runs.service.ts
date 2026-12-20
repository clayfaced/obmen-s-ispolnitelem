import { Inject, Injectable } from '@nestjs/common';
import {
  EXECUTOR_OPERATION_STATE_LABELS,
  RECONCILIATION_CATEGORY_LABELS,
  RECONCILIATION_INTERRUPTED_AFTER_MINUTES,
  RECONCILIATION_STATE_LABELS,
  type ReconciliationRun,
  type ReconciliationState,
  TASK_STATUS_LABELS,
  TECH_STATE_LABELS,
} from '@obmen/contracts';
import { sql } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import { ApiError } from '../http/api-error.js';
import type { StoredExecutorOperation, StoredTaskSnapshot } from './reconciliation-snapshots.js';

/** Запуск сверки для страницы запуска: итоги по категориям и несовпадения. */
@Injectable()
export class ReconciliationRunsService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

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
        const run = await trx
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
          ])
          .where('r.id', '=', id)
          .executeTakeFirst();
        if (run === undefined) throw ApiError.notFound('Запуск сверки не найден');

        const mismatches = await trx
          .selectFrom('reconciliation_mismatches')
          .selectAll()
          .where('run_id', '=', id)
          .orderBy('critical', 'desc')
          .orderBy('category')
          .orderBy('id')
          .execute();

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
            };
          }),
        };
      });
  }
}
