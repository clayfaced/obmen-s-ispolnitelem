import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import type { DB } from './schema.generated.js';

export type Database = Kysely<DB>;

/** Подключение к БД приложения. Транзакции и блокировки остаются в модулях (ADR-0024). */
export function createDatabase(connectionString: string): Database {
  return new Kysely<DB>({
    dialect: new PostgresDialect({
      pool: new pg.Pool({ connectionString, connectionTimeoutMillis: 5_000 }),
    }),
  });
}
