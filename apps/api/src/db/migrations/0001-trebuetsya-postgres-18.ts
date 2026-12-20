import { type Kysely, sql } from 'kysely';

/**
 * Схема опирается на PostgreSQL 18: вычисляемые столбцы по умолчанию виртуальные, поэтому `STORED`
 * пишется явно, а выражение меняется через `SET EXPRESSION` (ADR-0021). На более старой версии
 * миграции останавливаются здесь, а не на середине схемы.
 *
 * Каждая миграция сама открывает транзакцию: Migrator запущен с `disableTransactions: true`.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`
      DO $$
      BEGIN
        IF current_setting('server_version_num')::int < 180000 THEN
          RAISE EXCEPTION 'Нужен PostgreSQL 18 или новее, а запущен %', version();
        END IF;
      END
      $$
    `.execute(trx);
  });
}
