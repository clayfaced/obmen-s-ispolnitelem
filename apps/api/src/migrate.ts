import { seedDemoAccounts } from './auth/demo-accounts.js';
import { createDatabase } from './db/database.js';
import { migrateToLatest } from './db/migrate.js';
import { createLogger } from './logging/logging.js';
import { seedRecipients } from './recipients/demo-recipients.js';
import { loadSettingsOrExit } from './startup.js';

// Точка входа разового сервиса `migrate`: применяет миграции, на пустой БД заполняет демо-данные
// и завершается. API и фоновые процессы стартуют только после его успешного завершения.
const settings = loadSettingsOrExit(process.env, 'migrate');
const logger = createLogger(settings.logLevel, 'migrate');
const db = createDatabase(settings.databaseUrl);
try {
  const applied = await migrateToLatest(db);
  logger.info(
    { migrations: applied.map((migration) => migration.migrationName) },
    applied.length > 0 ? `Применено миграций: ${applied.length}` : 'Новых миграций нет',
  );
  // Учётные записи нужны в любом профиле: управления пользователями в приложении нет (ADR-0002).
  const accounts = await seedDemoAccounts(db);
  logger.info(
    accounts > 0
      ? `Созданы демо-учётные записи: ${accounts}`
      : 'Пользователи уже есть, демо-учётные записи не создаются',
  );
  // Справочник получателей тоже нужен в любом профиле: в приложении он не редактируется (ADR-0015).
  const recipients = await seedRecipients(db);
  logger.info(
    recipients > 0
      ? `Заполнен справочник получателей: ${recipients}`
      : 'Справочник получателей уже заполнен',
  );
} catch (error) {
  logger.fatal({ err: error }, error instanceof Error ? error.message : 'Миграции не применены');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
