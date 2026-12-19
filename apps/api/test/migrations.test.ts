import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/db/database.js';
import { migrateToLatest } from '../src/db/migrate.js';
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
});
