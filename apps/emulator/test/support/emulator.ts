import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createEmulatorApp } from '../../src/emulator-app.js';
import type { Env } from '../../src/settings/settings.js';
import { http } from './http.js';
import { TEST_TOKEN, testSettings } from './settings.js';
import { createTestDatabase } from './test-database.js';

export interface TestEmulator {
  app: INestApplication;
  /** Попытка по контракту с верным токеном. */
  attempt(operationKey: string, body: unknown): ReturnType<ReturnType<typeof http>['post']>;
  /** Запрос состояния по контракту с верным токеном. */
  state(operationKey: string): ReturnType<ReturnType<typeof http>['get']>;
  /** Запрос к API пульта. */
  console(path: string): ReturnType<ReturnType<typeof http>['get']>;
  /** POST в API пульта с телом JSON. */
  consolePost(path: string, body: unknown): ReturnType<ReturnType<typeof http>['post']>;
  close(): Promise<void>;
}

/** Эмулятор на своей пустой БД в общем контейнере PostgreSQL. */
export async function startTestEmulator(env: Env = {}): Promise<TestEmulator> {
  const testDb = await createTestDatabase();
  const app = await createEmulatorApp(testSettings({ DATABASE_URL: testDb.url, ...env }));
  await app.init();
  const bearer = `Bearer ${TEST_TOKEN}`;
  return {
    app,
    attempt: (operationKey, body) =>
      http(app)
        .post(`/v1/operations/${operationKey}/attempts`)
        .set('Authorization', bearer)
        .send(body as object),
    state: (operationKey) =>
      http(app).get(`/v1/operations/${operationKey}`).set('Authorization', bearer),
    console: (path) => http(app).get(`/console/api${path}`),
    consolePost: (path, body) =>
      http(app)
        .post(`/console/api${path}`)
        .send(body as object),
    close: async () => {
      await app.close();
      await testDb.drop();
    },
  };
}

/** Тело попытки, которое эмулятор принимает: срок действия — через минуту. */
export function attemptBody(
  overrides: {
    attemptId?: string;
    attemptNumber?: number;
    expiresAt?: string;
    recipientCode?: string;
    amountKopecks?: number;
  } = {},
) {
  return {
    attemptId: overrides.attemptId ?? randomUUID(),
    attemptNumber: overrides.attemptNumber ?? 1,
    expiresAt: overrides.expiresAt ?? new Date(Date.now() + 60_000).toISOString(),
    payout: {
      recipient: { code: overrides.recipientCode ?? 'R-001', name: 'ООО «Северный ветер»' },
      amountKopecks: overrides.amountKopecks ?? 150_000,
      purpose: 'Оплата по договору № 17',
    },
  };
}
