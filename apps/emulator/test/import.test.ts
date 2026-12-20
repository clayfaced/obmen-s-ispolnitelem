import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { isoTime } from './support/matchers.js';
import { type MessageReceiver, startMessageReceiver } from './support/message-receiver.js';
import { UNTIL } from './support/wait.js';

interface ConsoleOperation {
  operationKey: string;
  state: string;
  executionCount: number;
  executeAt: string | null;
  lastMessageNumber: number;
  result: { paymentDocumentNumber: string; executedAt: string } | null;
  rejection: { code: string; message: string } | null;
  messages: {
    messageNumber: number;
    kind: string;
    sendCount: number;
    deliveredAt: string | null;
  }[];
  attempts: { attemptId: string; attemptNumber: number; outcome: string }[];
}

const payout = {
  recipient: { code: 'RCP-001', name: 'ООО «Северный ветер»' },
  amountKopecks: 1_250_000,
  purpose: 'Оплата по договору № 17',
};

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/** Операция в состоянии «исполнена»: так её передают демо-данные приложения. */
function executedOperation(overrides: Record<string, unknown> = {}) {
  const attemptId = randomUUID();
  return {
    operationKey: randomUUID(),
    ...payout,
    registeredAt: minutesAgo(30),
    state: 'executed',
    result: { paymentDocumentNumber: '100500', executedAt: minutesAgo(29) },
    attempts: [
      {
        attemptId,
        attemptNumber: 1,
        expiresAt: minutesAgo(27),
        receivedAt: minutesAgo(30),
        outcome: 'registered',
      },
    ],
    ...overrides,
  };
}

describe('Импорт операций для демо-данных', () => {
  let emulator: TestEmulator;
  let receiver: MessageReceiver;

  beforeAll(async () => {
    receiver = await startMessageReceiver();
    emulator = await startTestEmulator({
      APP_MESSAGES_URL: receiver.url,
      EXECUTION_DELAY_SECONDS: '0',
    });
  });

  afterAll(async () => {
    await emulator.close();
    await receiver.close();
  });

  const operation = async (key: string) =>
    (await emulator.console(`/operations/${key}`)).body as ConsoleOperation;

  it('операция в каждом состоянии видна на пульте и по контракту так же, как зарегистрированная попыткой', async () => {
    const executed = executedOperation();
    const rejected = {
      operationKey: randomUUID(),
      ...payout,
      registeredAt: minutesAgo(20),
      state: 'rejected',
      rejection: { code: 'recipient_blocked', message: 'Получатель заблокирован исполнителем' },
      attempts: [],
    };
    const accepted = {
      operationKey: randomUUID(),
      ...payout,
      registeredAt: minutesAgo(10),
      state: 'accepted',
      executeAt: null,
      attempts: [],
    };

    const response = await emulator.consolePost('/operations/import', {
      operations: [executed, rejected, accepted],
    });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ imported: 3, skipped: 0 });

    expect(await operation(executed.operationKey)).toMatchObject({
      state: 'executed',
      executionCount: 1,
      executeAt: null,
      lastMessageNumber: 2,
      result: executed.result,
      rejection: null,
      attempts: [{ attemptId: executed.attempts[0]!.attemptId, attemptNumber: 1 }],
    });
    expect(await operation(rejected.operationKey)).toMatchObject({
      state: 'rejected',
      executionCount: 0,
      lastMessageNumber: 1,
      result: null,
      rejection: rejected.rejection,
    });
    expect(await operation(accepted.operationKey)).toMatchObject({
      state: 'accepted',
      executionCount: 0,
      executeAt: null,
      lastMessageNumber: 1,
    });

    const state = await emulator.state(executed.operationKey);
    expect(state.status).toBe(200);
    expect(state.body).toEqual({
      operationKey: executed.operationKey,
      state: 'executed',
      lastMessageNumber: 2,
      registeredAt: executed.registeredAt,
      result: executed.result,
      rejection: null,
    });
  });

  it('исполненная операция приходит со счётчиком исполнений: так задаётся «исполнено дважды»', async () => {
    const twice = executedOperation({ executionCount: 2 });

    const response = await emulator.consolePost('/operations/import', { operations: [twice] });

    expect(response.status).toBe(200);
    expect(await operation(twice.operationKey)).toMatchObject({
      state: 'executed',
      executionCount: 2,
      result: twice.result,
    });
  });

  it('счётчик исполнений бывает только у исполненной операции и не меньше 1', async () => {
    const zero = executedOperation({ executionCount: 0 });
    const accepted = {
      operationKey: randomUUID(),
      ...payout,
      registeredAt: minutesAgo(10),
      state: 'accepted',
      executeAt: null,
      executionCount: 1,
      attempts: [],
    };

    for (const bad of [zero, accepted]) {
      const response = await emulator.consolePost('/operations/import', { operations: [bad] });

      expect(response.status).toBe(400);
      expect((await emulator.console(`/operations/${bad.operationKey}`)).status).toBe(404);
    }
  });

  it('сообщения импортированной операции уже доставлены: приложению они не отправляются', async () => {
    const imported = executedOperation();
    await emulator.consolePost('/operations/import', { operations: [imported] });

    expect((await operation(imported.operationKey)).messages).toEqual([
      expect.objectContaining({ messageNumber: 1, kind: 'receipt', deliveredAt: isoTime }),
      expect.objectContaining({ messageNumber: 2, kind: 'result', deliveredAt: isoTime }),
    ]);
    // Барьер: отправлено всё, срок чего наступил раньше контрольной операции.
    await emulator.barrier({ messages: true });
    expect(receiver.forOperation(imported.operationKey)).toEqual([]);
  });

  it('исполнил после отказа, не сообщив: доставлен только отказ № 1, результата приложение не получало', async () => {
    const rejection = {
      code: 'recipient_blocked',
      message: 'Получатель заблокирован исполнителем',
    };
    const imported = executedOperation({ reportedRejection: rejection });

    const response = await emulator.consolePost('/operations/import', { operations: [imported] });

    expect(response.status).toBe(200);
    const stored = await operation(imported.operationKey);
    expect(stored).toMatchObject({ state: 'executed', executionCount: 1, rejection: null });
    expect(stored.messages).toEqual([
      expect.objectContaining({ messageNumber: 1, kind: 'rejection', deliveredAt: isoTime }),
    ]);
    // По контракту операция исполнена: так её увидит сверка.
    expect((await emulator.state(imported.operationKey)).body).toMatchObject({
      state: 'executed',
      result: imported.result,
    });
  });

  it('сообщил отказ, а операцию оставил принятой: доставлен только отказ № 1, по контракту операция принята', async () => {
    const rejection = {
      code: 'amount_over_limit',
      message: 'Сумма выше лимита исполнителя',
    };
    const imported = {
      operationKey: randomUUID(),
      ...payout,
      registeredAt: minutesAgo(10),
      state: 'accepted',
      executeAt: null,
      reportedRejection: rejection,
      attempts: [],
    };

    const response = await emulator.consolePost('/operations/import', { operations: [imported] });

    expect(response.status).toBe(200);
    const stored = await operation(imported.operationKey);
    expect(stored).toMatchObject({ state: 'accepted', executionCount: 0, rejection: null });
    expect(stored.messages).toEqual([
      expect.objectContaining({ messageNumber: 1, kind: 'rejection', deliveredAt: isoTime }),
    ]);
    // По контракту операция принята: так её увидит сверка.
    expect((await emulator.state(imported.operationKey)).body).toMatchObject({
      state: 'accepted',
      lastMessageNumber: 1,
      rejection: null,
    });
  });

  it('повторный импорт того же ключа ничего не меняет', async () => {
    const first = executedOperation();
    await emulator.consolePost('/operations/import', { operations: [first] });

    const again = await emulator.consolePost('/operations/import', {
      operations: [
        { ...first, state: 'rejected', result: undefined, rejection: { code: 'x', message: 'y' } },
      ],
    });

    expect(again.status).toBe(200);
    expect(again.body).toEqual({ imported: 0, skipped: 1 });
    const stored = await operation(first.operationKey);
    expect(stored).toMatchObject({ state: 'executed', executionCount: 1 });
    expect(stored.messages).toHaveLength(2);
    expect(stored.attempts).toHaveLength(1);
  });

  it('принятая операция со сроком исполнения исполняется в срок, без срока — не исполняется', async () => {
    const due = {
      operationKey: randomUUID(),
      ...payout,
      registeredAt: minutesAgo(1),
      state: 'accepted',
      executeAt: new Date(Date.now() + 300).toISOString(),
      attempts: [],
    };
    const never = { ...due, operationKey: randomUUID(), executeAt: null };
    await emulator.consolePost('/operations/import', { operations: [due, never] });

    await expect
      .poll(async () => (await operation(due.operationKey)).state, UNTIL)
      .toBe('executed');
    expect(await operation(due.operationKey)).toMatchObject({
      executionCount: 1,
      lastMessageNumber: 2,
    });
    await expect
      .poll(() => receiver.forOperation(due.operationKey).map((m) => m.body.kind), UNTIL)
      .toEqual(['result']);
    await emulator.barrier();
    expect(await operation(never.operationKey)).toMatchObject({
      state: 'accepted',
      executionCount: 0,
    });
  });

  it('номер платёжного документа новой операции больше импортированных', async () => {
    await emulator.consolePost('/operations/import', {
      operations: [
        executedOperation({
          result: { paymentDocumentNumber: '900123', executedAt: minutesAgo(5) },
        }),
      ],
    });
    const key = randomUUID();
    await emulator.attempt(key, attemptBody());

    await expect.poll(async () => (await operation(key)).state, UNTIL).toBe('executed');
    expect(Number((await operation(key)).result?.paymentDocumentNumber)).toBeGreaterThan(900_123);
  });

  it('несогласованная операция отвергается целиком с понятной ошибкой', async () => {
    const good = executedOperation();
    const bad = executedOperation({ result: null });

    const response = await emulator.consolePost('/operations/import', {
      operations: [good, bad],
    });

    expect(response.status).toBe(400);
    expect((response.body as { message: string }).message).toContain('operations.1');
    expect((await emulator.console(`/operations/${good.operationKey}`)).status).toBe(404);
  });
});
