import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { isoTime } from './support/matchers.js';

interface OperationsList {
  total: number;
  items: { operationKey: string; executionCount: number; state: string }[];
}

describe('API пульта', () => {
  let emulator: TestEmulator;

  beforeAll(async () => {
    emulator = await startTestEmulator({
      EXECUTION_DELAY_SECONDS: '60',
      AMOUNT_LIMIT_KOPECKS: '5000000',
      BLOCKED_RECIPIENTS: 'R-07,R-19',
    });
  });

  afterAll(async () => {
    await emulator.close();
  });

  it('список полученных операций — новые сверху, со счётчиком исполнений', async () => {
    const older = randomUUID();
    const newer = randomUUID();
    await emulator.attempt(older, attemptBody());
    await emulator.attempt(newer, attemptBody({ recipientCode: 'R-07' }));

    const response = await emulator.console('/operations');

    expect(response.status).toBe(200);
    const list = response.body as OperationsList;
    expect(list.total).toBe(2);
    expect(list.items.map((o) => [o.operationKey, o.state, o.executionCount])).toEqual([
      [newer, 'rejected', 0],
      [older, 'accepted', 0],
    ]);
  });

  it('одна операция — с содержанием, исходящими сообщениями и полученными попытками', async () => {
    const key = randomUUID();
    const first = attemptBody({ attemptNumber: 1 });
    await emulator.attempt(key, first);
    await emulator.attempt(key, attemptBody({ attemptNumber: 2 }));
    await emulator.attempt(
      key,
      attemptBody({ attemptNumber: 3, expiresAt: new Date(Date.now() - 1).toISOString() }),
    );

    const response = await emulator.console(`/operations/${key}`);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      operationKey: key,
      registeredAt: isoTime,
      state: 'accepted',
      executionCount: 0,
      executeAt: isoTime,
      lastMessageNumber: 1,
      recipient: first.payout.recipient,
      amountKopecks: first.payout.amountKopecks,
      purpose: first.payout.purpose,
      result: null,
      rejection: null,
      // Приёмника нет: квитанция ждёт повтора отправки.
      messages: [
        expect.objectContaining({
          messageNumber: 1,
          kind: 'receipt',
          body: expect.objectContaining({ kind: 'receipt', messageNumber: 1 }) as unknown,
          sendAt: isoTime,
          deliveredAt: null,
        }) as unknown,
      ],
      attempts: [
        expect.objectContaining({ attemptNumber: 1, outcome: 'registered' }) as unknown,
        expect.objectContaining({ attemptNumber: 2, outcome: 'known_state' }) as unknown,
        // Повтор известной операции получает известное состояние, даже просроченный.
        expect.objectContaining({ attemptNumber: 3, outcome: 'known_state' }) as unknown,
      ],
    });
  });

  it('поиск по части ключа операции, без учёта регистра: только совпавшие и их число', async () => {
    const wanted = randomUUID();
    await emulator.attempt(wanted, attemptBody());
    await emulator.attempt(randomUUID(), attemptBody());
    const part = wanted.slice(9, 23).toUpperCase();

    const response = await emulator.console(`/operations?key=${part}`);

    expect(response.status).toBe(200);
    const list = response.body as OperationsList;
    expect(list.total).toBe(1);
    expect(list.items.map((o) => o.operationKey)).toEqual([wanted]);
    expect((await emulator.console('/operations?key=не-ключ')).body).toEqual({
      total: 0,
      items: [],
    });
  });

  it('незнакомая операция — 404', async () => {
    expect((await emulator.console(`/operations/${randomUUID()}`)).status).toBe(404);
  });

  it('действующие правила: задержка исполнения, лимит и заблокированные получатели', async () => {
    const response = await emulator.console('/settings');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      executionDelaySeconds: 60,
      amountLimitKopecks: 5_000_000,
      blockedRecipientCodes: ['R-07', 'R-19'],
    });
  });
});
