import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startEntrypoint } from './support/run-entrypoint.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';

const baseEnv = {
  APP_PROFILE: 'demo',
  EXECUTOR_TOKEN: 'test-executor-token',
  LOG_LEVEL: 'info',
};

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

    it('migrate применяет миграции и завершается с кодом 0', async () => {
      const migrate = startEntrypoint('src/migrate.ts', { ...baseEnv, DATABASE_URL: testDb.url });

      const { exitCode, logs } = await migrate.exited;

      expect(exitCode).toBe(0);
      expect(logs.at(-1)).toMatchObject({ level: 'info', service: 'migrate' });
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

    // На Windows сигналы не доставляются процессу: kill() завершает его сразу.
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
