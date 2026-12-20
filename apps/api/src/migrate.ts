import { seedDemoAccounts } from './auth/demo-accounts.js';
import { createDatabase } from './db/database.js';
import { migrateToLatest } from './db/migrate.js';
import { seedDemoData } from './demo/seed-demo-data.js';
import { createLogger } from './logging/logging.js';
import { seedRecipients } from './recipients/demo-recipients.js';
import { loadSettingsOrExit } from './startup.js';

// Точка входа разового сервиса `migrate`: применяет миграции, на пустой БД заполняет демо-данные
// (в демо-профиле — вместе с эмулятором) и завершается. API и фоновые процессы стартуют только
// после его успешного завершения.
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
  // Задания с историями и согласованное состояние эмулятора (ADR-0019).
  const demo = await seedDemoData(db, settings);
  if (demo.seeded) {
    const { tasks, operations, byStatus, durationMs, generateMs, insertMs, importMs } = demo;
    logger.info(
      { tasks, operations, byStatus, durationMs, generateMs, insertMs, importMs },
      `Демо-данные заполнены: ${demo.tasks} заданий за ${(demo.durationMs / 1000).toFixed(1)} с`,
    );
  } else {
    logger.info(
      demo.reason === 'tasks_exist'
        ? 'Задания уже есть, демо-данные не заполняются'
        : 'Профиль «рабочий»: демо-данные заданий не заполняются',
    );
  }
} catch (error) {
  logger.fatal({ err: error }, error instanceof Error ? error.message : 'Миграции не применены');
  process.exitCode = 1;
} finally {
  await db.destroy();
}
