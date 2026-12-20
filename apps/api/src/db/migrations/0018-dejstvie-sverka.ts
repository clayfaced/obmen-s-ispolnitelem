import { type Kysely, sql } from 'kysely';

/**
 * Вид записи журнала действий «Сверка» (ADR-0014): запуск сверки и его итог, автор — оператор,
 * который её запустил. Новое значение enum — отдельной миграцией.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TYPE audit_action ADD VALUE 'reconciliation'`.execute(trx);
  });
}
