import { type Kysely, sql } from 'kysely';

/**
 * Поиск брошенных обменов (ADR-0020): задания с арендой — это обмены в пути или брошенные после
 * SIGKILL. Фоновый процесс каждый цикл ищет среди них те, у которых аренда истекла, а срок
 * следующего действия не наступил. Таких строк единицы, поэтому индекс частичный.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`
      CREATE INDEX tasks_lease_idx ON tasks (lease_expires_at) WHERE lease_expires_at IS NOT NULL
    `.execute(trx);
  });
}
