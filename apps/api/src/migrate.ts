import { createDatabase } from './db/database.js';
import { migrateToLatest } from './db/migrate.js';
import { createLogger } from './logging/logging.js';
import { loadSettingsOrExit } from './startup.js';

// Точка входа разового сервиса `migrate`: применяет миграции и завершается.
// API и фоновые процессы стартуют только после его успешного завершения.
const settings = loadSettingsOrExit(process.env, 'migrate');
const logger = createLogger(settings.logLevel, 'migrate');
const db = createDatabase(settings.databaseUrl);
try {
  const applied = await migrateToLatest(db);
  logger.info(
    { migrations: applied.map((migration) => migration.migrationName) },
    applied.length > 0 ? `Применено миграций: ${applied.length}` : 'Новых миграций нет',
  );
} catch (error) {
  logger.fatal({ err: error }, error instanceof Error ? error.message : 'Миграции не применены');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
