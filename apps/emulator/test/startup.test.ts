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
  const required = {
    DATABASE_URL: 'postgres://e:e@localhost:5432/e',
    EXECUTOR_TOKEN: 'token',
    APP_MESSAGES_URL: 'http://localhost:8080/api/executor/messages',
  };

  it('по умолчанию слушает порт 8081 и исполняет операцию через 10 с', () => {
    const settings = loadSettings(required);

    expect(settings.port).toBe(8081);
    expect(settings.rules.executionDelaySeconds).toBe(10);
  });

  it('без токена и адреса приложения не запускается, ошибка называет обе переменные', () => {
    const load = () => loadSettings({ DATABASE_URL: required.DATABASE_URL });

    expect(load).toThrow(/EXECUTOR_TOKEN/);
    expect(load).toThrow(/APP_MESSAGES_URL/);
  });

  it('заблокированные получатели задаются списком через запятую', () => {
    const settings = loadSettings({ ...required, BLOCKED_RECIPIENTS: ' R-1, R-2 ,,' });

    expect(settings.rules.blockedRecipientCodes).toEqual(['R-1', 'R-2']);
  });

  it('неверное значение не принимается, и ошибка называет переменную', () => {
    const load = () => loadSettings({ ...required, PORT: 'порт' });

    expect(load).toThrow(SettingsError);
    expect(load).toThrow(/PORT/);
  });

  it('сброс состояния через API пульта выключен, пока его не разрешили явно', () => {
    expect(loadSettings(required).consoleResetEnabled).toBe(false);
    expect(loadSettings({ ...required, CONSOLE_RESET_ENABLED: 'true' }).consoleResetEnabled).toBe(
      true,
    );
    expect(() => loadSettings({ ...required, CONSOLE_RESET_ENABLED: 'да' })).toThrow(
      /CONSOLE_RESET_ENABLED/,
    );
  });
});
