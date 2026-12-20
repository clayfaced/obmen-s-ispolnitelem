import { type Kysely, sql } from 'kysely';

/**
 * Расхождения сверки — записи очереди «Расхождение по сверке» (ADR-0009, ADR-0016).
 *
 * - Запись очереди ссылается на запуск, который нашёл расхождение. Отпечаток содержания у неё
 *   был с самого начала (миграция 0006); теперь по нему ищут: повторная сверка узнаёт запись
 *   с тем же содержанием. Открытая запись на одно содержание — одна: две одновременные сверки
 *   не поставят в очередь одно расхождение дважды.
 * - Несовпадение запуска ссылается на свою запись очереди: так страница запуска показывает
 *   разбор каждого расхождения. Ссылка есть у всех, кроме применённых сведений; у несовпадений,
 *   найденных до этой миграции, записей нет — ограничение проверяет только новые строки.
 * - «Уже разобрано» бывает и у операции без задания.
 * - Итоги прежних запусков получают новую категорию с нулём: итоги — все категории.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await trx.schema
      .alterTable('queue_records')
      .addColumn('reconciliation_run_id', 'bigint', (col) =>
        col.references('reconciliation_runs.id'),
      )
      .execute();
    // Повторная сверка: записи расхождения с тем же содержанием, открытые и разобранные.
    await sql`
      CREATE INDEX queue_records_fingerprint_idx ON queue_records (operation_key, fingerprint)
      WHERE fingerprint IS NOT NULL
    `.execute(trx);
    await sql`
      CREATE UNIQUE INDEX queue_records_open_fingerprint_key
      ON queue_records (operation_key, fingerprint)
      WHERE fingerprint IS NOT NULL AND resolved_at IS NULL
    `.execute(trx);

    await trx.schema
      .alterTable('reconciliation_mismatches')
      .addColumn('queue_record_id', 'bigint', (col) => col.references('queue_records.id'))
      .execute();
    await sql`
      ALTER TABLE reconciliation_mismatches
      ADD CONSTRAINT reconciliation_mismatches_queue_record
      CHECK ((category = 'applied') = (queue_record_id IS NULL)) NOT VALID
    `.execute(trx);
    await sql`
      ALTER TABLE reconciliation_mismatches DROP CONSTRAINT reconciliation_mismatches_task
    `.execute(trx);
    await trx.schema
      .alterTable('reconciliation_mismatches')
      .addCheckConstraint(
        'reconciliation_mismatches_task',
        sql`(category <> 'unknown_operation' OR task_number IS NULL)
          AND (category IN ('unknown_operation', 'executed_twice', 'already_resolved')
            OR task_number IS NOT NULL)
          AND (task_number IS NULL) = (ours IS NULL)`,
      )
      .execute();

    await sql`
      UPDATE reconciliation_runs SET totals = totals || '{"already_resolved": 0}'::jsonb
      WHERE totals IS NOT NULL AND NOT totals ? 'already_resolved'
    `.execute(trx);
  });
}
