import type { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createEmulatorApp } from '../src/emulator-app.js';
import { loadSettings, SettingsError } from '../src/settings/settings.js';
import { http } from './support/http.js';
import { testSettings } from './support/settings.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';

describe('Эмулятор на чистой БД', () => {
  let testDb: TestDatabase;
  let app: INestApplication;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    // Эмулятор сам применяет свои миграции при старте: в его БД пишет только он.
    app = await createEmulatorApp(testSettings({ DATABASE_URL: testDb.url }));
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await testDb.drop();
  });

  it('проверки живости отвечают ok', async () => {
    const live = await http(app).get('/health/live');
    const ready = await http(app).get('/health/ready');

    expect(live.status).toBe(200);
    expect(live.body).toEqual({ status: 'ok' });
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({ status: 'ok' });
  });

  it('по корневому адресу отдаёт пульт эмулятора', async () => {
    const response = await http(app).get('/');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toMatch(/text\/html/);
    expect(response.text).toContain('Пульт эмулятора');
  });
});

describe('Настройки эмулятора', () => {
  it('по умолчанию слушает порт 8081', () => {
    expect(loadSettings({ DATABASE_URL: 'postgres://e:e@localhost:5432/e' }).port).toBe(8081);
  });

  it('неверное значение не принимается, и ошибка называет переменную', () => {
    const load = () => loadSettings({ DATABASE_URL: 'postgres://e:e@localhost/e', PORT: 'порт' });

    expect(load).toThrow(SettingsError);
    expect(load).toThrow(/PORT/);
  });
});
