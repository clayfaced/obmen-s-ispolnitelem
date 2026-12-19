import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { isoTime } from './support/matchers.js';

interface StateBody {
  state: string;
  lastMessageNumber: number;
  registeredAt: string;
  result: { paymentDocumentNumber: string; executedAt: string } | null;
}

describe('Исполнение операции', () => {
  let emulator: TestEmulator;

  beforeAll(async () => {
    emulator = await startTestEmulator({ EXECUTION_DELAY_SECONDS: '1' });
  });

  afterAll(async () => {
    await emulator.close();
  });

  const stateOf = async (key: string) => (await emulator.state(key)).body as StateBody;

  it('в срок операция исполняется: номер платёжного документа, время исполнения, сообщение № 2', async () => {
    const key = randomUUID();
    await emulator.attempt(key, attemptBody());

    await expect.poll(async () => (await stateOf(key)).state, { timeout: 5_000 }).toBe('executed');

    const state = await stateOf(key);
    expect(state).toMatchObject({
      state: 'executed',
      lastMessageNumber: 2,
      result: {
        paymentDocumentNumber: expect.stringMatching(/^\d+$/) as string,
        executedAt: isoTime,
      },
    });
    const delayMs = Date.parse(state.result!.executedAt) - Date.parse(state.registeredAt);
    expect(delayMs).toBeGreaterThanOrEqual(1_000);
  });

  it('повтор с тем же ключом после исполнения возвращает результат, счётчик исполнений остаётся 1', async () => {
    const key = randomUUID();
    await emulator.attempt(key, attemptBody({ attemptNumber: 1 }));
    await expect.poll(async () => (await stateOf(key)).state, { timeout: 5_000 }).toBe('executed');

    const repeat = await emulator.attempt(key, attemptBody({ attemptNumber: 2 }));
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    expect(repeat.body).toEqual({ outcome: 'receipt', operation: await stateOf(key) });
    const operation = await emulator.console(`/operations/${key}`);
    expect(operation.status).toBe(200);
    expect(operation.body).toMatchObject({ operationKey: key, executionCount: 1 });
  });

  it('отклонённая операция не исполняется', async () => {
    const key = randomUUID();
    await emulator.attempt(key, attemptBody({ amountKopecks: 999_999_999_999 }));
    await new Promise((resolve) => setTimeout(resolve, 1_500));

    expect(await stateOf(key)).toMatchObject({ state: 'rejected', lastMessageNumber: 1 });
    expect((await emulator.console(`/operations/${key}`)).body).toMatchObject({
      executionCount: 0,
    });
  });
});
