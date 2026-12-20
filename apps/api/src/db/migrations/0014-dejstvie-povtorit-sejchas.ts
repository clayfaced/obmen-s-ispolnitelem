import { type Kysely, sql } from 'kysely';

/**
 * Вид записи журнала действий «Повторить сейчас» (ADR-0007, ADR-0014): оператор запросил
 * внеочередную попытку. Запись пишется в той же транзакции, что и само действие, с версией
 * карточки после него. Новое значение enum — отдельной миграцией.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TYPE audit_action ADD VALUE 'retry_now'`.execute(trx);
  });
}
