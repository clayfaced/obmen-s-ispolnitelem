import { type Kysely, sql } from 'kysely';

/**
 * Список операций за период для сверки (контракт, часть 4): страницы по курсору идут по времени
 * регистрации, затем по ключу операции. Индекс по этой паре заменяет индекс по времени регистрации:
 * его префикс служит и прежним запросам.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`
      CREATE INDEX operations_registered_at_key_idx ON operations (registered_at, operation_key)
    `.execute(trx);
    await sql`DROP INDEX operations_registered_at_idx`.execute(trx);
  });
}
