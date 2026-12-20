import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { expectResponseInContract } from './support/contract.js';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { someText } from './support/matchers.js';
import { type MessageReceiver, startMessageReceiver } from './support/message-receiver.js';
import { UNTIL } from './support/wait.js';

const ATTEMPTS = '/v1/operations/{operationKey}/attempts';
const STATE = '/v1/operations/{operationKey}';

/** Операция на пульте эмулятора. */
interface ConsoleDetails {
  state: string;
  executionCount: number;
  registeredAt: string;
  executeAt: string | null;
  lastMessageNumber: number;
  result: { paymentDocumentNumber: string; executedAt: string } | null;
  messages: {
    messageNumber: number;
    kind: string;
    body: unknown;
    sendAt: string;
    sendCount: number;
    deliveredAt: string | null;
    faults: string[];
  }[];
  attempts: {
    attemptId: string;
    attemptNumber: number;
    receivedAt: string;
    outcome: string;
    faults: string[];
  }[];
}

describe('Сбои эмулятора', () => {
  let receiver: MessageReceiver;
  let emulator: TestEmulator;

  beforeAll(async () => {
    receiver = await startMessageReceiver();
    emulator = await startTestEmulator({
      APP_MESSAGES_URL: receiver.url,
      EXECUTION_DELAY_SECONDS: '0',
      MESSAGE_RETRY_PAUSE_MIN_SECONDS: '1',
      MESSAGE_RETRY_PAUSE_MAX_SECONDS: '2',
    });
  });

  afterEach(async () => {
    await emulator.consoleDelete('/faults');
    receiver.respondWith(() => 204);
  });

  afterAll(async () => {
    await emulator.close();
    await receiver.close();
  });

  const details = async (key: string) =>
    (await emulator.console(`/operations/${key}`)).body as ConsoleDetails;

  const enable = async (fault: Record<string, unknown>) => {
    const response = await emulator.consolePost('/faults', fault);
    expect(response.status).toBe(201);
    return response.body as { id: number };
  };

  const activeFaults = async () =>
    ((await emulator.console('/faults')).body as { items: unknown[] }).items;

  describe('недоступность', () => {
    it('на N запросов: попытка и запрос состояния получают 503, операция не регистрируется; затем обычные ответы', async () => {
      const key = randomUUID();
      await enable({ kind: 'unavailable', count: 2 });

      const attempt = await emulator.attempt(key, attemptBody({ attemptNumber: 1 }));
      const state = await emulator.state(key);

      expect([attempt.status, state.status]).toEqual([503, 503]);
      expect(attempt.body).toEqual({ error: 'unavailable', message: someText });
      expectResponseInContract('post', ATTEMPTS, attempt);
      expectResponseInContract('get', STATE, state);
      expect(await activeFaults()).toEqual([]);

      const next = await emulator.attempt(key, attemptBody({ attemptNumber: 2 }));

      expect(next.body).toMatchObject({ outcome: 'receipt' });
      // Попытка в недоступность следа не оставила: операцию зарегистрировала вторая.
      expect((await details(key)).attempts).toEqual([
        expect.objectContaining({ attemptNumber: 2, outcome: 'registered' }),
      ]);
    });

    it('до выключения для одного ключа: его запросы получают 503, его сообщения не отправляются; другие операции работают', async () => {
      const key = randomUUID();
      // Квитанция и результат операции ждут повтора отправки: приложение пока отвечает ошибкой.
      receiver.respondWith((message) => (message.operationKey === key ? 503 : 204));
      await emulator.attempt(key, attemptBody());
      await expect
        .poll(
          async () => (await details(key)).messages.filter((m) => m.sendCount > 0).length,
          UNTIL,
        )
        .toBe(2);

      const fault = await enable({ kind: 'unavailable', operationKey: key });
      // Шаг отправки, начатый до включения, закончен.
      await emulator.barrier({ messages: true });
      const held = (await details(key)).messages;
      // Срок повтора каждого сообщения наступил, и цикл отправки уже прошёл дальше.
      const lastDue = Math.max(...held.map((m) => Date.parse(m.sendAt)));
      await expect.poll(() => Date.now() > lastDue, UNTIL).toBe(true);
      await emulator.barrier({ messages: true });

      expect((await details(key)).messages).toEqual(held);
      expect((await emulator.attempt(key, attemptBody({ attemptNumber: 2 }))).status).toBe(503);
      expect((await emulator.state(key)).status).toBe(503);
      const other = randomUUID();
      expect((await emulator.attempt(other, attemptBody())).body).toMatchObject({
        outcome: 'receipt',
      });
      expect((await emulator.state(other)).status).toBe(200);
      expect(await activeFaults()).toHaveLength(1);

      receiver.respondWith(() => 204);
      await emulator.consoleDelete(`/faults/${fault.id}`);

      await expect
        .poll(async () => (await details(key)).messages.every((m) => m.deliveredAt !== null), UNTIL)
        .toBe(true);
      expect((await emulator.state(key)).status).toBe(200);
    });
  });

  describe('ошибка формата', () => {
    it('на N попыток: 400 format_error, операция не регистрируется; следующая попытка регистрирует', async () => {
      const key = randomUUID();
      await enable({ kind: 'format_error', count: 2 });

      const first = await emulator.attempt(key, attemptBody({ attemptNumber: 1 }));
      const second = await emulator.attempt(key, attemptBody({ attemptNumber: 2 }));

      expect([first.status, second.status]).toEqual([400, 400]);
      expect(first.body).toEqual({ error: 'format_error', message: someText });
      expectResponseInContract('post', ATTEMPTS, first);
      expect((await emulator.state(key)).status).toBe(404);

      const third = await emulator.attempt(key, attemptBody({ attemptNumber: 3 }));

      expect(third.body).toMatchObject({ outcome: 'receipt' });
      // Журнал попыток показывает, какие попытки получили ошибку формата от сбоя.
      expect(
        (await details(key)).attempts.map((a) => [a.attemptNumber, a.outcome, a.faults]),
      ).toEqual([
        [1, 'format_error', ['format_error']],
        [2, 'format_error', ['format_error']],
        [3, 'registered', []],
      ]);
    });

    it('до выключения для одного ключа: каждая его попытка получает 400, другие операции регистрируются', async () => {
      const key = randomUUID();
      const fault = await enable({ kind: 'format_error', operationKey: key });

      const answers = [
        await emulator.attempt(key, attemptBody({ attemptNumber: 1 })),
        await emulator.attempt(key, attemptBody({ attemptNumber: 2 })),
        await emulator.attempt(key, attemptBody({ attemptNumber: 3 })),
      ];
      const other = await emulator.attempt(randomUUID(), attemptBody());

      expect(answers.map((a) => a.status)).toEqual([400, 400, 400]);
      expect(other.body).toMatchObject({ outcome: 'receipt' });

      await emulator.consoleDelete(`/faults/${fault.id}`);

      expect((await emulator.attempt(key, attemptBody({ attemptNumber: 4 }))).body).toMatchObject({
        outcome: 'receipt',
      });
    });
  });
});
