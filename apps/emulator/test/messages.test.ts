import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { isoTime } from './support/matchers.js';
import { type MessageReceiver, startMessageReceiver } from './support/message-receiver.js';
import { TEST_TOKEN } from './support/settings.js';

describe('Сообщения исполнителя приложению', () => {
  let receiver: MessageReceiver;
  let emulator: TestEmulator;

  beforeAll(async () => {
    receiver = await startMessageReceiver();
    emulator = await startTestEmulator({
      APP_MESSAGES_URL: receiver.url,
      EXECUTION_DELAY_SECONDS: '1',
      BLOCKED_RECIPIENTS: 'R-BLOCKED',
      MESSAGE_RETRY_PAUSE_MIN_SECONDS: '1',
      MESSAGE_RETRY_PAUSE_MAX_SECONDS: '60',
    });
  });

  afterAll(async () => {
    await emulator.close();
    await receiver.close();
  });

  beforeEach(() => {
    receiver.respondWith(() => 204);
  });

  it('квитанция уходит с номером 1, результат — с номером 2, оба с токеном контракта', async () => {
    const key = randomUUID();
    const registered = await emulator.attempt(key, attemptBody());

    await expect.poll(() => receiver.forOperation(key).length, { timeout: 5_000 }).toBe(2);

    const [receipt, result] = receiver.forOperation(key);
    expect(receipt!.headers.authorization).toBe(`Bearer ${TEST_TOKEN}`);
    expect(receipt!.headers['content-type']).toMatch(/^application\/json/);
    expect(receipt!.body).toEqual({
      operationKey: key,
      messageNumber: 1,
      kind: 'receipt',
      receipt: {
        registeredAt: (registered.body as { operation: { registeredAt: string } }).operation
          .registeredAt,
      },
    });
    expect(result!.body).toEqual({
      operationKey: key,
      messageNumber: 2,
      kind: 'result',
      result: ((await emulator.state(key)).body as { result: unknown }).result,
    });
  });

  it('отказ при регистрации уходит с номером 1, других сообщений нет', async () => {
    const key = randomUUID();
    await emulator.attempt(key, attemptBody({ recipientCode: 'R-BLOCKED' }));

    await expect.poll(() => receiver.forOperation(key).length, { timeout: 5_000 }).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    expect(receiver.forOperation(key).map((m) => m.body)).toEqual([
      {
        operationKey: key,
        messageNumber: 1,
        kind: 'rejection',
        rejection: { code: 'recipient_blocked', message: 'Получатель заблокирован исполнителем' },
      },
    ]);
  });

  it('сообщение повторяется до ответа 2xx с тем же номером и растущей паузой', async () => {
    const key = randomUUID();
    // Квитанция дважды получает ошибку, затем принимается; результат принимается сразу.
    receiver.respondWith((message, nth) =>
      message.operationKey === key && message.messageNumber === 1 && nth <= 2 ? 503 : 204,
    );
    await emulator.attempt(key, attemptBody());

    await expect
      .poll(() => receiver.forOperation(key).filter((m) => m.body.messageNumber === 1).length, {
        timeout: 10_000,
      })
      .toBe(3);

    const receipts = receiver.forOperation(key).filter((m) => m.body.messageNumber === 1);
    expect(new Set(receipts.map((m) => JSON.stringify(m.body))).size).toBe(1);
    const [first, second, third] = receipts.map((m) => m.receivedAt);
    expect(second! - first!).toBeGreaterThanOrEqual(900);
    expect(third! - second!).toBeGreaterThanOrEqual(1_900);

    // Доставку эмулятор отмечает после ответа приложения: отметку ждём.
    await expect
      .poll(async () => {
        const details = await emulator.console(`/operations/${key}`);
        return (details.body as { messages: unknown[] }).messages;
      })
      .toContainEqual(
        expect.objectContaining({ messageNumber: 1, sendCount: 3, deliveredAt: isoTime }),
      );
  });
});
