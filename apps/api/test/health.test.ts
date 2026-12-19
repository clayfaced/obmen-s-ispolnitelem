import type { INestApplication } from '@nestjs/common';
import { http } from './support/http.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../src/api-app.js';
import { createDatabase } from '../src/db/database.js';
import { migrateToLatest } from '../src/db/migrate.js';
import { testSettings } from './support/settings.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';

describe('Проверки живости API', () => {
  describe('на чистой БД после миграций', () => {
    let testDb: TestDatabase;
    let app: INestApplication;

    beforeAll(async () => {
      testDb = await createTestDatabase();
      const db = createDatabase(testDb.url);
      await migrateToLatest(db);
      await db.destroy();
      app = await createApiApp(testSettings({ DATABASE_URL: testDb.url }));
      await app.init();
    });

    afterAll(async () => {
      await app.close();
      await testDb.drop();
    });

    it('/health/live отвечает, что процесс жив', async () => {
      const response = await http(app).get('/health/live');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
    });

    it('/health/ready отвечает, что API готов принимать запросы', async () => {
      const response = await http(app).get('/health/ready');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ status: 'ok' });
    });
  });

  describe('когда БД недоступна', () => {
    let app: INestApplication;

    beforeAll(async () => {
      // Порт 1 на локальной машине закрыт: подключение сразу получает отказ.
      app = await createApiApp(
        testSettings({ DATABASE_URL: 'postgres://obmen:obmen@127.0.0.1:1/obmen' }),
      );
      await app.init();
    });

    afterAll(async () => {
      await app.close();
    });

    it('/health/ready отвечает 503, а /health/live — 200', async () => {
      const ready = await http(app).get('/health/ready');
      const live = await http(app).get('/health/live');

      expect(ready.status).toBe(503);
      expect(ready.body).toEqual({ status: 'unavailable' });
      expect(live.status).toBe(200);
    });
  });
});
