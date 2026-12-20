import { type Kysely, sql } from 'kysely';

/**
 * Виды записей журнала действий для обмена (ADR-0014): каждая попытка и каждый запрос состояния
 * пишутся в журнал в той же транзакции, что и их исход. Новое значение enum нельзя использовать
 * в транзакции, которая его добавила, поэтому это отдельная миграция.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TYPE audit_action ADD VALUE 'attempt'`.execute(trx);
    await sql`ALTER TYPE audit_action ADD VALUE 'status_query'`.execute(trx);
  });
}
