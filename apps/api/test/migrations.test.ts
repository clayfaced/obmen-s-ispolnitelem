import { reconciliationRunSchema } from '@obmen/contracts';
import { sql } from 'kysely';
import { Migrator } from 'kysely/migration';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/db/database.js';
import { migrateToLatest } from '../src/db/migrate.js';
import { migrations } from '../src/db/migrations/index.js';
import { runKyselyCodegen } from '../scripts/kysely-codegen.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';

describe('Миграции БД приложения', () => {
  let testDb: TestDatabase;
  let db: Database;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    db = createDatabase(testDb.url);
  });

  afterAll(async () => {
    await db.destroy();
    await testDb.drop();
  });

  it('применяются на чистой БД за один запуск, повторный запуск ничего не меняет', async () => {
    const first = await migrateToLatest(db);
    expect(first.length).toBeGreaterThan(0);
    expect(first.every((m) => m.status === 'Success')).toBe(true);

    const second = await migrateToLatest(db);
    expect(second).toEqual([]);
  });

  it('типы БД в репозитории совпадают со схемой после миграций (иначе — npm run db:codegen)', async () => {
    await migrateToLatest(db);

    const { ok, output } = runKyselyCodegen(testDb.url, 'verify');

    expect(ok, output).toBe(true);
  });

  it('итоги запуска сверки, сохранённого до новых категорий, читаются контрактом: новые категории — 0', async () => {
    const oldDb = await createTestDatabase();
    const old = createDatabase(oldDb.url);
    try {
      // БД, какой она была при первой версии сверки, и запуск с итогами по её семи категориям.
      const migrator = new Migrator({
        db: old,
        provider: { getMigrations: () => Promise.resolve(migrations) },
        disableTransactions: true,
      });
      expect((await migrator.migrateTo('0017-sverka')).error).toBeUndefined();
      const firstTotals = {
        match: 4980,
        applied: 2,
        done_mismatch: 1,
        rejected_executed: 1,
        receipt_missing: 0,
        unknown_operation: 0,
        executed_twice: 0,
      };
      await sql`
        INSERT INTO users (login, password_hash, role, display_name)
        VALUES ('operator', '-', 'operator', 'Оператор')
      `.execute(old);
      await sql`
        INSERT INTO reconciliation_runs (started_by, started_at, finished_at, period_from,
          period_to, state, task_count, operation_count, totals)
        SELECT id, now(), now(), now() - interval '1 day', now(), 'completed', 4984, 4983,
          ${JSON.stringify(firstTotals)}::jsonb
        FROM users
      `.execute(old);

      await migrateToLatest(old);

      const { rows } = await sql<{
        totals: unknown;
      }>`SELECT totals FROM reconciliation_runs`.execute(old);
      expect(reconciliationRunSchema.shape.totals.parse(rows[0]?.totals)).toEqual({
        ...firstTotals,
        rejected_accepted: 0,
        already_resolved: 0,
      });
    } finally {
      await old.destroy();
      await oldDb.drop();
    }
  });
});
