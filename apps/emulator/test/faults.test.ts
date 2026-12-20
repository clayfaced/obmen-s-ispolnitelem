import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { expectResponseInContract } from './support/contract.js';
import { createEmulatorApp } from '../src/emulator-app.js';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { http } from './support/http.js';
import { someText } from './support/matchers.js';
import { type MessageReceiver, startMessageReceiver } from './support/message-receiver.js';
import { TEST_TOKEN, testSettings } from './support/settings.js';
import { createTestDatabase } from './support/test-database.js';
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
    expiresAt: string;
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
      BLOCKED_RECIPIENTS: 'R-BLOCKED',
      MESSAGE_RETRY_PAUSE_MIN_SECONDS: '1',
      MESSAGE_RETRY_PAUSE_MAX_SECONDS: '2',
    });
  });

  afterEach(async () => {
    await emulator.consoleDelete('/faults');
    receiver.respondWith(() => 204);
    // Исполнения и отправки этой проверки закончены: сбой для всех операций в следующей
    // проверке срабатывает только на её операциях.
    await emulator.barrier({ messages: true });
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

  /** Ответ на запрос или «нет ответа», если соединение разорвано. */
  const answerOf = (request: PromiseLike<{ status: number }>) =>
    Promise.resolve(request).then(
      (response) => response.status,
      () => 'нет ответа' as const,
    );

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

  describe('потеря ответа после исполнения', () => {
    it('на N попыток для одного ключа: операция регистрируется, соединение рвётся без ответа; повтор получает ответ', async () => {
      const key = randomUUID();
      await enable({ kind: 'response_lost', operationKey: key, count: 1 });

      const lost = await answerOf(emulator.attempt(key, attemptBody({ attemptNumber: 1 })));
      const other = await emulator.attempt(randomUUID(), attemptBody());

      expect(lost).toBe('нет ответа');
      expect(other.body).toMatchObject({ outcome: 'receipt' });
      expect((await emulator.state(key)).status).toBe(200);

      const repeat = await emulator.attempt(key, attemptBody({ attemptNumber: 2 }));

      expect(repeat.body).toMatchObject({ outcome: 'receipt' });
      expect(
        (await details(key)).attempts.map((a) => [a.attemptNumber, a.outcome, a.faults]),
      ).toEqual([
        [1, 'registered', ['response_lost']],
        [2, 'known_state', []],
      ]);
    });

    it('до выключения для всех операций: каждая попытка остаётся без ответа', async () => {
      const keys = [randomUUID(), randomUUID()];
      const fault = await enable({ kind: 'response_lost' });

      for (const key of keys) {
        expect(await answerOf(emulator.attempt(key, attemptBody()))).toBe('нет ответа');
        expect((await emulator.state(key)).status).toBe(200);
      }

      await emulator.consoleDelete(`/faults/${fault.id}`);

      expect(
        (await emulator.attempt(keys[0]!, attemptBody({ attemptNumber: 2 }))).body,
      ).toMatchObject({ outcome: 'receipt' });
    });
  });

  describe('задержка попытки', () => {
    it('на N попыток для одного ключа: попытка удерживается, затем проверяется её срок действия', async () => {
      const key = randomUUID();
      await enable({ kind: 'attempt_delay', operationKey: key, count: 1, delaySeconds: 4 });
      // Срок с запасом на сам запрос: незадержанная попытка успевает, задержанная — нет.
      const expiresAt = () => new Date(Date.now() + 2_500).toISOString();

      const startedAt = Date.now();
      const [held, other] = await Promise.all([
        emulator.attempt(key, attemptBody({ attemptNumber: 1, expiresAt: expiresAt() })),
        emulator.attempt(randomUUID(), attemptBody({ expiresAt: expiresAt() })),
      ]);

      expect(held.body).toEqual({ outcome: 'attempt_expired' });
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(4_000);
      expect(other.body).toMatchObject({ outcome: 'receipt' });
      expect((await emulator.state(key)).status).toBe(404);

      const next = await emulator.attempt(key, attemptBody({ attemptNumber: 2 }));

      expect(next.body).toMatchObject({ outcome: 'receipt' });
      const [first, second] = (await details(key)).attempts;
      expect([first, second].map((a) => [a!.attemptNumber, a!.outcome, a!.faults])).toEqual([
        [1, 'attempt_expired', ['attempt_delay']],
        [2, 'registered', []],
      ]);
      // В журнале — время прихода: попытка пришла в срок и просрочилась, пока её держали.
      expect(Date.parse(first!.receivedAt)).toBeLessThan(Date.parse(first!.expiresAt));
    });

    it('до выключения для всех операций: каждая попытка удерживается и регистрируется, если срок не истёк', async () => {
      const keys = [randomUUID(), randomUUID()];
      const fault = await enable({ kind: 'attempt_delay', delaySeconds: 1 });

      const startedAt = Date.now();
      const answers = await Promise.all(keys.map((key) => emulator.attempt(key, attemptBody())));

      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1_000);
      expect(answers.map((a) => (a.body as { outcome: string }).outcome)).toEqual([
        'receipt',
        'receipt',
      ]);
      for (const key of keys) {
        expect((await details(key)).attempts).toEqual([
          expect.objectContaining({ outcome: 'registered', faults: ['attempt_delay'] }),
        ]);
      }

      await emulator.consoleDelete(`/faults/${fault.id}`);
      const key = randomUUID();
      await emulator.attempt(key, attemptBody());

      expect((await details(key)).attempts).toEqual([
        expect.objectContaining({ outcome: 'registered', faults: [] }),
      ]);
    });
  });

  describe('без защиты от повторов', () => {
    const executed = async (key: string) => {
      await emulator.attempt(key, attemptBody({ attemptNumber: 1 }));
      await expect.poll(async () => (await details(key)).state, UNTIL).toBe('executed');
    };
    const repeat = (key: string, attemptNumber: number) =>
      emulator.attempt(key, attemptBody({ attemptNumber }));

    it('до выключения для одного ключа: каждый повтор исполняет операцию заново, ответ — прежнее состояние', async () => {
      const key = randomUUID();
      const other = randomUUID();
      await enable({ kind: 'no_idempotency', operationKey: key });
      await executed(key);
      await executed(other);

      const second = await repeat(key, 2);
      await repeat(key, 3);
      await repeat(other, 2);

      expect(second.body).toEqual({
        outcome: 'receipt',
        operation: (await emulator.state(key)).body as unknown,
      });
      const operation = await details(key);
      expect(operation.executionCount).toBe(3);
      expect(operation.attempts.map((a) => [a.attemptNumber, a.outcome, a.faults])).toEqual([
        [1, 'registered', []],
        [2, 'known_state', ['no_idempotency']],
        [3, 'known_state', ['no_idempotency']],
      ]);
      // Повторное исполнение не шлёт новых сообщений: дефект виден только по счётчику.
      expect(operation.messages.map((m) => m.messageNumber)).toEqual([1, 2]);
      expect((await details(other)).executionCount).toBe(1);
    });

    it('повтор до исполнения операцию не исполняет: счётчик — только фактические исполнения, сбой ждёт исполненной операции', async () => {
      const key = randomUUID();
      // Операция остаётся принятой: её срок исполнения сдвигается на час.
      await enable({ kind: 'result_delay', operationKey: key, delaySeconds: 3600 });
      await emulator.attempt(key, attemptBody({ attemptNumber: 1 }));
      await enable({ kind: 'no_idempotency', operationKey: key, count: 1 });

      await repeat(key, 2);

      const accepted = await details(key);
      expect(accepted).toMatchObject({ state: 'accepted', executionCount: 0 });
      expect(accepted.attempts.at(-1)).toMatchObject({ outcome: 'known_state', faults: [] });
      expect(await activeFaults()).toContainEqual(
        expect.objectContaining({ kind: 'no_idempotency', remaining: 1 }),
      );
    });

    it('на N повторов для всех операций: исполняет заново N раз; отклонённая операция не исполняется', async () => {
      const key = randomUUID();
      const rejected = randomUUID();
      await executed(key);
      await emulator.attempt(rejected, attemptBody({ recipientCode: 'R-BLOCKED' }));
      await enable({ kind: 'no_idempotency', count: 1 });

      await repeat(rejected, 2);
      await repeat(key, 2);
      await repeat(key, 3);

      expect((await details(rejected)).executionCount).toBe(0);
      expect((await details(key)).executionCount).toBe(2);
      expect(await activeFaults()).toEqual([]);
    });
  });

  describe('задержка результата', () => {
    it('на N исполнений для одного ключа: срок исполнения сдвигается на заданное время', async () => {
      const key = randomUUID();
      const other = randomUUID();
      await enable({ kind: 'result_delay', operationKey: key, count: 1, delaySeconds: 2 });

      await Promise.all([
        emulator.attempt(key, attemptBody()),
        emulator.attempt(other, attemptBody()),
      ]);
      await expect.poll(async () => (await details(key)).state, UNTIL).toBe('executed');

      const delayed = await details(key);
      const intime = await details(other);
      const executedAt = (o: ConsoleDetails) => Date.parse(o.result!.executedAt);
      expect(executedAt(delayed) - Date.parse(delayed.registeredAt)).toBeGreaterThanOrEqual(2_000);
      expect(executedAt(intime)).toBeLessThan(executedAt(delayed));
      expect(delayed.executionCount).toBe(1);
      expect(await activeFaults()).toEqual([]);
    });

    it('до выключения для одного ключа: срок сдвигается снова и снова, после выключения операция исполняется', async () => {
      const key = randomUUID();
      const fault = await enable({ kind: 'result_delay', operationKey: key, delaySeconds: 1 });
      await emulator.attempt(key, attemptBody());

      // Срок сдвинут не один раз: каждый раз, когда он наступал.
      await expect
        .poll(async () => {
          const operation = await details(key);
          return (
            operation.state === 'accepted' &&
            Date.parse(operation.executeAt!) - Date.parse(operation.registeredAt) >= 2_000
          );
        }, UNTIL)
        .toBe(true);
      const other = randomUUID();
      await emulator.attempt(other, attemptBody());
      await expect.poll(async () => (await details(other)).state, UNTIL).toBe('executed');
      expect((await details(key)).state).toBe('accepted');

      await emulator.consoleDelete(`/faults/${fault.id}`);

      await expect.poll(async () => (await details(key)).state, UNTIL).toBe('executed');
    });
  });

  describe('повтор результата', () => {
    const resultsReceived = (key: string) =>
      receiver.forOperation(key).filter((m) => m.body.messageNumber === 2);

    it('на N результатов для всех операций: сообщение с результатом уходит дважды с тем же номером', async () => {
      const key = randomUUID();
      await enable({ kind: 'duplicate_result', count: 1 });

      await emulator.attempt(key, attemptBody());
      await expect.poll(() => resultsReceived(key).length, UNTIL).toBe(2);

      const [first, second] = resultsReceived(key);
      expect(second!.body).toEqual(first!.body);
      expect((await details(key)).messages.map((m) => [m.messageNumber, m.kind, m.faults])).toEqual(
        [
          [1, 'receipt', []],
          [2, 'result', []],
          [2, 'result', ['duplicate_result']],
        ],
      );
      expect(await activeFaults()).toEqual([]);

      const next = randomUUID();
      await emulator.attempt(next, attemptBody());
      await expect.poll(() => resultsReceived(next).length, UNTIL).toBe(1);
      await emulator.barrier({ messages: true });
      expect(resultsReceived(next)).toHaveLength(1);
    });

    it('до выключения для одного ключа: повторяется только его результат', async () => {
      const key = randomUUID();
      const other = randomUUID();
      await enable({ kind: 'duplicate_result', operationKey: key });

      await Promise.all([
        emulator.attempt(key, attemptBody()),
        emulator.attempt(other, attemptBody()),
      ]);
      await expect.poll(() => resultsReceived(key).length, UNTIL).toBe(2);
      await emulator.barrier({ messages: true });

      expect(resultsReceived(other)).toHaveLength(1);
      expect(await activeFaults()).toHaveLength(1);
    });
  });

  describe('противоречивый итог', () => {
    const CONTRADICTION = {
      code: 'payment_returned',
      message: 'Выплата возвращена банком получателя: счёт закрыт',
    };
    const numbersReceived = (key: string) =>
      receiver
        .forOperation(key)
        .map((m) => m.body.messageNumber)
        .sort();

    it('на N результатов для одного ключа: после результата уходит отказ со следующим номером', async () => {
      const key = randomUUID();
      const other = randomUUID();
      await enable({ kind: 'contradictory_outcome', operationKey: key, count: 1 });

      await Promise.all([
        emulator.attempt(key, attemptBody()),
        emulator.attempt(other, attemptBody()),
      ]);
      await expect.poll(() => numbersReceived(key), UNTIL).toEqual([1, 2, 3]);
      await emulator.barrier({ messages: true });

      expect(receiver.forOperation(key).find((m) => m.body.messageNumber === 3)!.body).toEqual({
        operationKey: key,
        messageNumber: 3,
        kind: 'rejection',
        rejection: CONTRADICTION,
      });
      // Исполнитель противоречит сам себе: его состояние — по-прежнему исполнена.
      expect((await emulator.state(key)).body).toMatchObject({
        state: 'executed',
        lastMessageNumber: 2,
      });
      expect((await details(key)).messages.at(-1)).toMatchObject({
        messageNumber: 3,
        faults: ['contradictory_outcome'],
      });
      expect(numbersReceived(other)).toEqual([1, 2]);
      expect(await activeFaults()).toEqual([]);
    });

    it('отказ уходит только после доставки результата: результат не принят с первого раза — отказ ждёт его повтора', async () => {
      const key = randomUUID();
      await enable({ kind: 'contradictory_outcome', operationKey: key, count: 1 });
      receiver.respondWith((message, nth) =>
        message.operationKey === key && message.messageNumber === 2 && nth === 1 ? 503 : 204,
      );

      await emulator.attempt(key, attemptBody());
      await expect.poll(() => numbersReceived(key), UNTIL).toEqual([1, 2, 2, 3]);

      const arrivals = receiver
        .forOperation(key)
        .map((m) => m.body.messageNumber)
        .filter((n) => n !== 1);
      expect(arrivals).toEqual([2, 2, 3]);
    });

    it('до выключения для всех операций: отказ после каждого результата', async () => {
      const keys = [randomUUID(), randomUUID()];
      await enable({ kind: 'contradictory_outcome' });

      for (const key of keys) await emulator.attempt(key, attemptBody());

      for (const key of keys) {
        await expect.poll(() => numbersReceived(key), UNTIL).toEqual([1, 2, 3]);
      }
      expect(await activeFaults()).toHaveLength(1);
    });
  });

  describe('неразбираемое сообщение', () => {
    it('на N отправок для одного ключа: следующее сообщение уходит испорченным, остальные — как обычно', async () => {
      const key = randomUUID();
      const other = randomUUID();
      await enable({ kind: 'garbled_message', operationKey: key, count: 1 });

      await Promise.all([
        emulator.attempt(key, attemptBody()),
        emulator.attempt(other, attemptBody()),
      ]);
      await expect
        .poll(async () => (await details(key)).messages.every((m) => m.deliveredAt), UNTIL)
        .toBe(true);
      await expect.poll(() => receiver.forOperation(other).length, UNTIL).toBe(2);

      // Первой ушла квитанция — испорченной: не JSON, но с ключом операции в тексте.
      const [garbled, ...more] = receiver.garbledFor(key);
      expect(more).toEqual([]);
      const receipt = (await details(key)).messages.find((m) => m.messageNumber === 1)!;
      expect(JSON.stringify(receipt.body).startsWith(garbled!.text)).toBe(true);
      expect(receipt).toMatchObject({ sendCount: 1, faults: ['garbled_message'] });
      expect(receiver.forOperation(key).map((m) => m.body.messageNumber)).toEqual([2]);
      expect(await activeFaults()).toEqual([]);
    });

    it('до выключения для всех операций: каждое сообщение уходит испорченным', async () => {
      const key = randomUUID();
      const fault = await enable({ kind: 'garbled_message' });

      await emulator.attempt(key, attemptBody());

      await expect.poll(() => receiver.garbledFor(key).length, UNTIL).toBe(2);
      expect(receiver.forOperation(key)).toEqual([]);

      await emulator.consoleDelete(`/faults/${fault.id}`);
      const next = randomUUID();
      await emulator.attempt(next, attemptBody());

      await expect.poll(() => receiver.forOperation(next).length, UNTIL).toBe(2);
      expect(receiver.garbledFor(next)).toEqual([]);
    });
  });
});

describe('Остановка эмулятора во время задержки попытки', () => {
  it('задержанная попытка остаётся без ответа и без регистрации, остановка не ждёт конца задержки', async () => {
    const testDb = await createTestDatabase();
    const settings = testSettings({ DATABASE_URL: testDb.url });
    const running = await createEmulatorApp(settings);
    await running.init();
    await http(running)
      .post('/console/api/faults')
      .send({ kind: 'attempt_delay', count: 1, delaySeconds: 600 });
    const attempt = Promise.resolve(
      http(running)
        .post(`/v1/operations/${randomUUID()}/attempts`)
        .set('Authorization', `Bearer ${TEST_TOKEN}`)
        .send(attemptBody()),
    ).then(
      (response) => response.status,
      () => 'нет ответа' as const,
    );
    // Сбой исчерпан: попытка его взяла и ждёт.
    await expect
      .poll(async () => (await http(running).get('/console/api/faults')).body as unknown, UNTIL)
      .toEqual({ items: [] });

    const startedAt = Date.now();
    await running.close();

    expect(Date.now() - startedAt).toBeLessThan(30_000);
    expect(await attempt).toBe('нет ответа');
    const restarted = await createEmulatorApp(settings);
    await restarted.init();
    expect((await http(restarted).get('/console/api/operations')).body).toMatchObject({ total: 0 });
    await restarted.close();
    await testDb.drop();
  });
});
