import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { expect } from 'vitest';
import { createEmulatorApp } from '../../src/emulator-app.js';
import type { Env } from '../../src/settings/settings.js';
import { http } from './http.js';
import { TEST_TOKEN, testSettings } from './settings.js';
import { createTestDatabase } from './test-database.js';
import { UNTIL } from './wait.js';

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
  /** DELETE в API пульта. */
  consoleDelete(path: string): ReturnType<ReturnType<typeof http>['delete']>;
  /**
   * Барьер вместо паузы наугад перед проверкой «больше ничего не произошло». Регистрирует
   * контрольную операцию и ждёт её исполнения, а с `messages` — и доставки обоих её сообщений.
   * Циклы исполнения и отправки берут работу по возрастанию срока, поэтому к этому моменту
   * исполнено и отправлено всё, срок чего наступил раньше.
   */
  barrier(options?: { messages?: boolean }): Promise<void>;
  close(): Promise<void>;
}

interface ConsoleMessage {
  deliveredAt: string | null;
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
    consoleDelete: (path) => http(app).delete(`/console/api${path}`),
    barrier: async ({ messages = false } = {}) => {
      const control = randomUUID();
      const accepted = await http(app)
        .post(`/v1/operations/${control}/attempts`)
        .set('Authorization', bearer)
        .send(attemptBody());
      expect(accepted.body).toMatchObject({ outcome: 'receipt' });
      await expect
        .poll(async () => {
          const details = await http(app).get(`/console/api/operations/${control}`);
          const body = details.body as { state: string; messages: ConsoleMessage[] };
          return messages
            ? body.messages.length === 2 && body.messages.every((m) => m.deliveredAt !== null)
            : body.state === 'executed';
        }, UNTIL)
        .toBe(true);
    },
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
