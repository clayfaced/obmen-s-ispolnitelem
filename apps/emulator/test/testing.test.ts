import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type RunningEmulator, startEmulator } from '../src/testing.js';
import { attemptBody } from './support/emulator.js';
import { type MessageReceiver, startMessageReceiver } from './support/message-receiver.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';
import { UNTIL } from './support/wait.js';

describe('Эмулятор в процессе проверки другого пакета', () => {
  let testDb: TestDatabase;
  let receiver: MessageReceiver;
  let emulator: RunningEmulator;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    receiver = await startMessageReceiver();
    emulator = await startEmulator({
      DATABASE_URL: testDb.url,
      EXECUTOR_TOKEN: 'stand-token',
      APP_MESSAGES_URL: receiver.url,
      EXECUTION_DELAY_SECONDS: '0',
    });
  });

  afterAll(async () => {
    await emulator.close();
    await receiver.close();
    await testDb.drop();
  });

  it('слушает свободный порт: попытка по HTTP исполняется, итог приходит сообщением', async () => {
    const key = randomUUID();

    const response = await fetch(`${emulator.url}/v1/operations/${key}/attempts`, {
      method: 'POST',
      headers: { authorization: 'Bearer stand-token', 'content-type': 'application/json' },
      body: JSON.stringify(attemptBody()),
    });

    expect(response.status).toBe(200);
    // Оба сообщения могут уйти одним шагом отправки — порядок прихода не важен, важны номера.
    await expect
      .poll(
        () =>
          receiver
            .forOperation(key)
            .map((m) => m.body)
            .sort((a, b) => a.messageNumber - b.messageNumber)
            .map((body) => body.kind),
        UNTIL,
      )
      .toEqual(['receipt', 'result']);
  });
});
