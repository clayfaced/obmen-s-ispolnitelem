import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { isoTime } from './support/matchers.js';
import { type MessageReceiver, startMessageReceiver } from './support/message-receiver.js';
import { TEST_TOKEN } from './support/settings.js';
import { UNTIL } from './support/wait.js';

/** Исходящее сообщение на пульте эмулятора. */
interface ConsoleMessage {
  messageNumber: number;
  sendAt: string;
  sendCount: number;
  deliveredAt: string | null;
}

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

    await expect.poll(() => receiver.forOperation(key).length, UNTIL).toBe(2);

    // Порядок прихода не обещан (ADR-0006): сообщения разбираются по номеру.
    const [receipt, result] = receiver
      .forOperation(key)
      .sort((a, b) => a.body.messageNumber - b.body.messageNumber);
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

    await expect.poll(() => receiver.forOperation(key).length, UNTIL).toBe(1);
    // Срок исполнения и отправки прошёл — результата за отказом не последовало.
    await emulator.barrier({ messages: true });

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

    // Ждём не число отправок за отведённое время, а отметку о доставке: эмулятор ставит её после
    // ответа 2xx. Тогда все отправки квитанции уже пришли.
    const receiptOnConsole = async () => {
      const details = await emulator.console(`/operations/${key}`);
      const { messages } = details.body as { messages: ConsoleMessage[] };
      return messages.find((m) => m.messageNumber === 1);
    };
    await expect
      .poll(receiptOnConsole, UNTIL)
      .toMatchObject({ sendCount: 3, deliveredAt: isoTime });
    const delivered = (await receiptOnConsole())!;

    const receipts = receiver.forOperation(key).filter((m) => m.body.messageNumber === 1);
    expect(receipts).toHaveLength(3);
    expect(new Set(receipts.map((m) => JSON.stringify(m.body))).size).toBe(1);
    // Пауза растёт: 1 с после первой неудачи, 2 с после второй. Занятая машина паузы только
    // удлиняет, поэтому проверяются нижние границы, а не число отправок в окне.
    const [first, second, third] = receipts.map((m) => m.receivedAt);
    expect(second! - first!).toBeGreaterThanOrEqual(900);
    expect(third! - second!).toBeGreaterThanOrEqual(1_900);
    // Третья отправка — не раньше срока, который эмулятор назначил после второй неудачи.
    expect(third!).toBeGreaterThanOrEqual(Date.parse(delivered.sendAt));
  });
});
