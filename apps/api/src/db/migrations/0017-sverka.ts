import { type Kysely, sql } from 'kysely';

/**
 * Сверка (ADR-0009, ADR-0014, ADR-0016): запуски и их несовпадения.
 *
 * - Запуск: кто и когда начал и закончил, период создания заданий, состояние (идёт, завершён,
 *   ошибка), сколько заданий сверено и сколько операций прислал исполнитель, итоги по
 *   категориям. «Прерван» не хранится: так показывается запуск, который идёт слишком долго.
 * - Несовпадение: всё, кроме «совпадает», — применённые сведения и расхождения. Снимки обеих
 *   сторон — как сверка их увидела. У операции, которой нет у нас, задания нет.
 * - Сведения, применённые сверкой, и записи журнала о ней ссылаются на запуск.
 * - Значения категорий повторяют ядро правил (`src/rules/reconciliation.ts`), порядок — порядок
 *   итогов.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`
      CREATE TYPE reconciliation_state AS ENUM ('running', 'completed', 'failed')
    `.execute(trx);
    await sql`
      CREATE TYPE reconciliation_category AS ENUM (
        'match',
        'applied',
        'done_mismatch',
        'rejected_executed',
        'receipt_missing',
        'unknown_operation',
        'executed_twice'
      )
    `.execute(trx);

    await trx.schema
      .createTable('reconciliation_runs')
      .addColumn('id', 'bigint', (col) => col.primaryKey().generatedAlwaysAsIdentity())
      .addColumn('started_by', 'integer', (col) => col.notNull().references('users.id'))
      .addColumn('started_at', 'timestamptz', (col) => col.notNull())
      .addColumn('finished_at', 'timestamptz')
      // Период создания заданий: начало включительно, конец не включая.
      .addColumn('period_from', 'timestamptz', (col) => col.notNull())
      .addColumn('period_to', 'timestamptz', (col) => col.notNull())
      .addColumn('state', sql`reconciliation_state`, (col) => col.notNull().defaultTo('running'))
      .addColumn('task_count', 'integer')
      .addColumn('operation_count', 'integer')
      // Сколько заданий и операций в каждой категории: `{ "match": 4980, "applied": 2, … }`.
      .addColumn('totals', 'jsonb')
      // Почему запуск не завершён: например, исполнитель недоступен.
      .addColumn('error', 'text')
      .addCheckConstraint('reconciliation_runs_period_order', sql`period_from < period_to`)
      .addCheckConstraint(
        'reconciliation_runs_finished_unless_running',
        sql`(state = 'running') = (finished_at IS NULL)`,
      )
      .addCheckConstraint(
        'reconciliation_runs_error_when_failed',
        sql`(state = 'failed') = (error IS NOT NULL)`,
      )
      .addCheckConstraint(
        'reconciliation_runs_totals_when_completed',
        sql`(state = 'completed') = (totals IS NOT NULL)
          AND (state = 'completed') = (task_count IS NOT NULL)
          AND (state = 'completed') = (operation_count IS NOT NULL)`,
      )
      .execute();

    await trx.schema
      .createTable('reconciliation_mismatches')
      .addColumn('id', 'bigint', (col) => col.primaryKey().generatedAlwaysAsIdentity())
      .addColumn('run_id', 'bigint', (col) => col.notNull().references('reconciliation_runs.id'))
      .addColumn('category', sql`reconciliation_category`, (col) => col.notNull())
      .addColumn('critical', 'boolean', (col) => col.notNull())
      .addColumn('operation_key', 'uuid', (col) => col.notNull())
      .addColumn('task_number', 'integer', (col) => col.references('tasks.number'))
      // Суть с риска, как у записи очереди, и полное описание.
      .addColumn('summary', 'text', (col) => col.notNull())
      .addColumn('description', 'text', (col) => col.notNull())
      // Наше задание до сверки и операция исполнителя, как их увидела сверка.
      .addColumn('ours', 'jsonb')
      .addColumn('theirs', 'jsonb')
      .addColumn('created_at', 'timestamptz', (col) => col.notNull())
      .addCheckConstraint('reconciliation_mismatches_not_match', sql`category <> 'match'`)
      .addCheckConstraint(
        'reconciliation_mismatches_task',
        sql`(category <> 'unknown_operation' OR task_number IS NULL)
          AND (category IN ('unknown_operation', 'executed_twice') OR task_number IS NOT NULL)
          AND (task_number IS NULL) = (ours IS NULL)`,
      )
      .execute();
    // Страница запуска: несовпадения одного запуска.
    await sql`
      CREATE INDEX reconciliation_mismatches_run_idx ON reconciliation_mismatches (run_id, id)
    `.execute(trx);

    // Сведения, применённые сверкой, ссылаются на запуск, как ответ — на попытку.
    await trx.schema
      .alterTable('executor_info')
      .addColumn('reconciliation_run_id', 'bigint', (col) =>
        col.references('reconciliation_runs.id'),
      )
      .execute();
    await sql`ALTER TABLE executor_info DROP CONSTRAINT executor_info_source_link`.execute(trx);
    await trx.schema
      .alterTable('executor_info')
      .addCheckConstraint(
        'executor_info_source_link',
        sql`
          (source <> 'attempt' OR attempt_id IS NOT NULL)
          AND (source <> 'status_query' OR status_query_id IS NOT NULL)
          AND (source <> 'message' OR message_id IS NOT NULL)
          AND (source <> 'reconciliation' OR reconciliation_run_id IS NOT NULL)
        `,
      )
      .execute();

    // Запись журнала о запуске и о том, что применила сверка, ссылается на запуск (ADR-0014).
    await trx.schema
      .alterTable('audit_log')
      .addColumn('reconciliation_run_id', 'bigint', (col) =>
        col.references('reconciliation_runs.id'),
      )
      .execute();
    await trx.schema
      .alterTable('audit_log')
      .addCheckConstraint(
        'audit_log_reconciliation_object_has_run',
        sql`object <> 'reconciliation_run' OR reconciliation_run_id IS NOT NULL`,
      )
      .execute();
  });
}
