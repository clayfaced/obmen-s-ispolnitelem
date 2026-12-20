import { randomUUID } from 'node:crypto';
import { rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../src/api-app.js';
import { http } from './support/http.js';
import { startEntrypoint } from './support/run-entrypoint.js';
import { testSettings } from './support/settings.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';
import { UNTIL } from './support/wait.js';

const baseEnv = {
  APP_PROFILE: 'demo',
  EXECUTOR_TOKEN: 'test-executor-token',
  LOG_LEVEL: 'info',
};

/** migrate без демо-данных заданий: их заполнение с эмулятором проверяет demo-data.test.ts. */
const migrateEnv = { ...baseEnv, APP_PROFILE: 'production' };

describe('Запуск процессов пакета API', () => {
  it.each(['src/main.ts', 'src/worker.ts', 'src/migrate.ts'])(
    '%s при неверной настройке не стартует и называет неверное значение',
    async (entrypoint) => {
      const run = startEntrypoint(entrypoint, {
        ...baseEnv,
        DATABASE_URL: 'postgres://obmen:obmen@127.0.0.1:1/obmen',
        NO_RESULT_AFTER_SECONDS: 'две минуты',
      });

      const { exitCode, logs } = await run.exited;

      expect(exitCode).toBe(1);
      expect(logs.at(-1)).toMatchObject({ level: 'fatal' });
      expect(logs.at(-1)?.msg).toContain('NO_RESULT_AFTER_SECONDS');
    },
  );

  describe('на чистой БД', () => {
    let testDb: TestDatabase;

    beforeAll(async () => {
      testDb = await createTestDatabase();
    });

    afterAll(async () => {
      await testDb.drop();
    });

    it('migrate применяет миграции, заполняет демо-учётные записи и завершается с кодом 0', async () => {
      const migrate = startEntrypoint('src/migrate.ts', {
        ...migrateEnv,
        DATABASE_URL: testDb.url,
      });

      const { exitCode, logs } = await migrate.exited;

      expect(exitCode).toBe(0);
      expect(logs.at(-1)).toMatchObject({ level: 'info', service: 'migrate' });
      expect(logs.map((record) => record.msg)).toEqual(
        expect.arrayContaining([
          'Созданы демо-учётные записи: 5',
          'Профиль «рабочий»: демо-данные заданий не заполняются',
        ]),
      );

      const app = await createApiApp(testSettings({ DATABASE_URL: testDb.url }));
      await app.init();
      try {
        const login = await http(app)
          .post('/api/auth/login')
          .send({ login: 'kovaleva', password: 'demo' });
        expect(login.status).toBe(200);
      } finally {
        await app.close();
      }
    });

    it('повторный migrate не меняет уже заполненные учётные записи', async () => {
      const migrate = startEntrypoint('src/migrate.ts', {
        ...migrateEnv,
        DATABASE_URL: testDb.url,
      });

      const { exitCode, logs } = await migrate.exited;

      expect(exitCode).toBe(0);
      expect(logs.map((record) => record.msg)).toContain(
        'Пользователи уже есть, демо-учётные записи не создаются',
      );
    });

    it('фоновый процесс стартует и пишет в лог свои настройки', async () => {
      const worker = startEntrypoint('src/worker.ts', { ...baseEnv, DATABASE_URL: testDb.url });

      const started = await worker.waitForLog((record) => record.msg === 'Фоновый процесс запущен');
      worker.kill();
      await worker.exited;

      expect(started).toMatchObject({
        service: 'worker',
        worker: { pollIntervalMs: 1000, batchSize: 10, concurrency: 10, leaseSeconds: 30 },
      });
    });

    it('фоновый процесс отмечает каждый цикл в файле проверки живости', async () => {
      const heartbeat = join(tmpdir(), `worker-heartbeat-${randomUUID()}`);
      const worker = startEntrypoint('src/worker.ts', {
        ...baseEnv,
        DATABASE_URL: testDb.url,
        WORKER_POLL_INTERVAL_MS: '100',
        WORKER_HEARTBEAT_FILE: heartbeat,
      });
      try {
        await worker.waitForLog((record) => record.msg === 'Фоновый процесс запущен');
        const first = await vi.waitFor(() => statSync(heartbeat).mtimeMs, UNTIL);
        await vi.waitFor(() => expect(statSync(heartbeat).mtimeMs).toBeGreaterThan(first), UNTIL);
      } finally {
        worker.kill();
        await worker.exited;
        rmSync(heartbeat, { force: true });
      }
    });

    // На Windows сигналы не доставляются процессу: kill() завершает его сразу. Проверка идёт
    // в Linux (команда прогона в контейнере — ADR-0022).
    it.skipIf(process.platform === 'win32')(
      'фоновый процесс стартует, пишет в лог и по SIGTERM завершается с кодом 0',
      async () => {
        const worker = startEntrypoint('src/worker.ts', { ...baseEnv, DATABASE_URL: testDb.url });
        await worker.waitForLog((record) => record.msg === 'Фоновый процесс запущен');

        worker.kill('SIGTERM');
        const { exitCode, logs } = await worker.exited;

        expect(exitCode).toBe(0);
        expect(logs.map((record) => record.msg)).toContain('Фоновый процесс остановлен');
      },
    );
  });
});
