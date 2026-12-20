import { Kysely, PostgresDialect, type Transaction } from 'kysely';
import pg from 'pg';
import type { DB } from './schema.generated.js';

export type Database = Kysely<DB>;

/**
 * Согласованное чтение несколькими запросами — страница и число строк, карточка и её журнал:
 * одна транзакция REPEATABLE READ только для чтения, а не запросы на разных подключениях пула.
 */
export function readSnapshot<T>(
  db: Database,
  read: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  return db
    .transaction()
    .setIsolationLevel('repeatable read')
    .setAccessMode('read only')
    .execute(read);
}

/** Подключение к БД приложения. Транзакции и блокировки остаются в модулях (ADR-0024). */
export function createDatabase(connectionString: string): Database {
  return new Kysely<DB>({
    dialect: new PostgresDialect({
      pool: new pg.Pool({ connectionString, connectionTimeoutMillis: 5_000 }),
    }),
  });
}
