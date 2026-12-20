import { type Kysely, sql } from 'kysely';

/**
 * Категория сверки «„Отклонено“, а исполнитель принял» (ADR-0009): у нас «Отклонено», а у
 * исполнителя операция принята и не исполнена. Новое значение enum — отдельной миграцией, рядом
 * с «„Отклонено“, а исполнитель исполнил»: порядок значений — порядок итогов и несовпадений
 * запуска. Итоги прежних запусков получают новую категорию с нулём: итоги — все категории.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`
      ALTER TYPE reconciliation_category ADD VALUE 'rejected_accepted' AFTER 'rejected_executed'
    `.execute(trx);
    await sql`
      UPDATE reconciliation_runs SET totals = totals || '{"rejected_accepted": 0}'::jsonb
      WHERE totals IS NOT NULL AND NOT totals ? 'rejected_accepted'
    `.execute(trx);
  });
}
