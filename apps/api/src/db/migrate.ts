import type { Kysely } from 'kysely';
import { type MigrationResult, Migrator } from 'kysely/migration';
import { migrations } from './migrations/index.js';

/**
 * Применяет все ожидающие миграции и возвращает применённые.
 *
 * `disableTransactions: true`: каждая миграция сама открывает свою транзакцию. Так значение enum,
 * добавленное одной миграцией, зафиксировано до того, как его используют следующие, даже когда
 * на чистой БД все миграции применяются за один запуск (ADR-0024). Migrator берёт блокировку,
 * поэтому два одновременных запуска идут по очереди.
 */
// Миграции не зависят от сгенерированных типов: схема на момент миграции другая (документация Kysely).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function migrateToLatest(db: Kysely<any>): Promise<MigrationResult[]> {
  const migrator = new Migrator({
    db,
    provider: { getMigrations: () => Promise.resolve(migrations) },
    disableTransactions: true,
  });
  const { error, results = [] } = await migrator.migrateToLatest();
  if (error !== undefined) {
    throw new MigrationError(results, error);
  }
  return results;
}

export class MigrationError extends Error {
  constructor(
    readonly results: MigrationResult[],
    cause: unknown,
  ) {
    const failed = results.find((result) => result.status === 'Error');
    super(
      failed === undefined
        ? 'Миграции не применены'
        : `Миграция ${failed.migrationName} не применена`,
      { cause },
    );
    this.name = 'MigrationError';
  }
}
