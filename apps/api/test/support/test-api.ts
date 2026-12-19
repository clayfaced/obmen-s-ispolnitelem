import { type INestApplication, Module, type Type } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { configureApiApp } from '../../src/api-app.js';
import { ApiModule } from '../../src/api.module.js';
import { seedDemoAccounts } from '../../src/auth/demo-accounts.js';
import { createDatabase } from '../../src/db/database.js';
import { migrateToLatest } from '../../src/db/migrate.js';
import { seedRecipients } from '../../src/recipients/demo-recipients.js';
import type { Env } from '../../src/settings/settings.js';
import { testSettings } from './settings.js';
import { createTestDatabase } from './test-database.js';

export interface TestApi {
  app: INestApplication;
  /** Адрес БД этого API: своя пустая БД после миграций и демо-учётных записей. */
  databaseUrl: string;
  /** Закрывает приложение и удаляет БД. */
  close(): Promise<void>;
}

export interface TestApiOptions {
  /** Переменные окружения поверх {@link testSettings}: профиль, пороги в секундах. */
  env?: Env;
  /** Дополнительные контроллеры, которых нет в приложении, например для проверки guard. */
  controllers?: Type[];
}

/**
 * API приложения на своей БД в общем контейнере PostgreSQL 18: миграции применены, демо-учётные
 * записи и справочник получателей заполнены, как после `migrate`. Запросы — `http(api.app)`, сессия — `signIn(...)`.
 */
export async function startTestApi(options: TestApiOptions = {}): Promise<TestApi> {
  const testDb = await createTestDatabase();
  const db = createDatabase(testDb.url);
  try {
    await migrateToLatest(db);
    await seedDemoAccounts(db);
    await seedRecipients(db);
  } finally {
    await db.destroy();
  }

  const settings = testSettings({ DATABASE_URL: testDb.url, ...options.env });
  @Module({ imports: [ApiModule.forRoot(settings)], controllers: options.controllers ?? [] })
  class TestApiModule {}

  const app = await NestFactory.create<NestExpressApplication>(TestApiModule, { bufferLogs: true });
  configureApiApp(app, settings);
  await app.init();

  return {
    app,
    databaseUrl: testDb.url,
    close: async () => {
      await app.close();
      await testDb.drop();
    },
  };
}
