import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { createDatabase } from '../src/db/database.js';
import { migrateToLatest } from '../src/db/migrate.js';
import { POSTGRES_IMAGE } from '../test/support/postgres-image.js';
import { runKyselyCodegen, SCHEMA_FILE } from './kysely-codegen.js';

// `npm run db:codegen`: временный PostgreSQL 18, все миграции, затем kysely-codegen.
// Нужны только Docker и Node.
const container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
try {
  const db = createDatabase(container.getConnectionUri());
  await migrateToLatest(db);
  await db.destroy();

  const { ok, output } = runKyselyCodegen(container.getConnectionUri(), 'write');
  process.stdout.write(output);
  if (!ok) {
    process.exitCode = 1;
  } else {
    console.log(`Типы БД записаны в ${SCHEMA_FILE}`);
  }
} finally {
  await container.stop();
}
