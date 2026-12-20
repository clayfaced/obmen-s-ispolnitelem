import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONTRACT_PATH,
  expectMessageInContract,
  expectResponseInContract,
} from './support/contract.js';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { http } from './support/http.js';
import { type MessageReceiver, startMessageReceiver } from './support/message-receiver.js';
import { UNTIL } from './support/wait.js';

const ATTEMPTS = '/v1/operations/{operationKey}/attempts';
const STATE = '/v1/operations/{operationKey}';

describe('Описание контракта в OpenAPI', () => {
  let receiver: MessageReceiver;
  let emulator: TestEmulator;

  beforeAll(async () => {
    receiver = await startMessageReceiver();
    emulator = await startTestEmulator({
      APP_MESSAGES_URL: receiver.url,
      EXECUTION_DELAY_SECONDS: '0',
      BLOCKED_RECIPIENTS: 'R-BLOCKED',
    });
  });

  afterAll(async () => {
    await emulator.close();
    await receiver.close();
  });

  it('эмулятор отдаёт описание, написанное руками', async () => {
    const response = await http(emulator.app).get('/openapi.yaml');

    expect(response.status).toBe(200);
    expect(response.text).toBe(readFileSync(CONTRACT_PATH, 'utf8'));
    expect(response.text).toMatch(/^openapi: 3\.1\./);
  });

  it('ответы на попытку и запрос состояния соответствуют описанию', async () => {
    const accepted = randomUUID();
    const rejected = randomUUID();
    const responses = {
      receipt: await emulator.attempt(accepted, attemptBody()),
      repeat: await emulator.attempt(accepted, attemptBody({ attemptNumber: 2 })),
      rejected: await emulator.attempt(rejected, attemptBody({ recipientCode: 'R-BLOCKED' })),
      expired: await emulator.attempt(
        randomUUID(),
        attemptBody({ expiresAt: new Date(Date.now() - 1).toISOString() }),
      ),
      formatError: await emulator.attempt(randomUUID(), { attemptNumber: 'первая' }),
      unauthorized: await http(emulator.app).post(`/v1/operations/${accepted}/attempts`).send({}),
    };
    await expect
      .poll(async () => ((await emulator.state(accepted)).body as { state: string }).state, UNTIL)
      .toBe('executed');
    const states = {
      executed: await emulator.state(accepted),
      rejected: await emulator.state(rejected),
      notFound: await emulator.state(randomUUID()),
      unauthorized: await http(emulator.app).get(`/v1/operations/${accepted}`),
    };

    expect(Object.values(responses).map((r) => r.status)).toEqual([200, 200, 200, 200, 400, 401]);
    for (const response of Object.values(responses)) {
      expectResponseInContract('post', ATTEMPTS, response);
    }
    expect(Object.values(states).map((r) => r.status)).toEqual([200, 200, 404, 401]);
    for (const response of Object.values(states)) {
      expectResponseInContract('get', STATE, response);
    }
  });

  it('сообщения исполнителя соответствуют описанию', async () => {
    const accepted = randomUUID();
    const rejected = randomUUID();
    await emulator.attempt(accepted, attemptBody());
    await emulator.attempt(rejected, attemptBody({ recipientCode: 'R-BLOCKED' }));

    await expect
      .poll(
        () => receiver.forOperation(accepted).length + receiver.forOperation(rejected).length,
        UNTIL,
      )
      .toBe(3);

    const messages = [...receiver.forOperation(accepted), ...receiver.forOperation(rejected)];
    expect(messages.map((m) => m.body.kind).sort()).toEqual(['receipt', 'rejection', 'result']);
    for (const message of messages) {
      expectMessageInContract(message.body);
    }
  });
});
