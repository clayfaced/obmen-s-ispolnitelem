import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { http } from './support/http.js';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { isoTime, someText } from './support/matchers.js';

describe('Попытка: регистрация операции', () => {
  let emulator: TestEmulator;

  beforeAll(async () => {
    emulator = await startTestEmulator({
      EXECUTION_DELAY_SECONDS: '60',
      AMOUNT_LIMIT_KOPECKS: '1000000',
      BLOCKED_RECIPIENTS: 'R-BLOCKED, R-STOP',
    });
  });

  afterAll(async () => {
    await emulator.close();
  });

  it('новая операция регистрируется, ответ — квитанция с состоянием «принята»', async () => {
    const key = randomUUID();

    const response = await emulator.attempt(key, attemptBody());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      outcome: 'receipt',
      operation: {
        operationKey: key,
        state: 'accepted',
        lastMessageNumber: 1,
        registeredAt: isoTime,
        result: null,
        rejection: null,
      },
    });
  });

  it('повтор с тем же ключом и новой попыткой возвращает известное состояние', async () => {
    const key = randomUUID();
    const first = await emulator.attempt(key, attemptBody({ attemptNumber: 1 }));

    const repeat = await emulator.attempt(key, attemptBody({ attemptNumber: 2 }));

    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual(first.body);
  });

  it('просроченная по часам эмулятора попытка не регистрирует операцию', async () => {
    const key = randomUUID();
    const expiresAt = new Date(Date.now() - 1_000).toISOString();

    const response = await emulator.attempt(key, attemptBody({ expiresAt }));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ outcome: 'attempt_expired' });
    expect((await emulator.state(key)).status).toBe(404);
  });

  it('просроченный повтор уже зарегистрированной операции возвращает известное состояние, а не «попытка просрочена»', async () => {
    const key = randomUUID();
    const first = await emulator.attempt(key, attemptBody({ attemptNumber: 1 }));
    const expiresAt = new Date(Date.now() - 1_000).toISOString();

    const repeat = await emulator.attempt(key, attemptBody({ attemptNumber: 2, expiresAt }));

    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual(first.body);
  });

  it('заблокированный получатель — отказ, операция зарегистрирована отклонённой', async () => {
    const key = randomUUID();

    const response = await emulator.attempt(key, attemptBody({ recipientCode: 'R-STOP' }));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      outcome: 'rejected',
      operation: {
        operationKey: key,
        state: 'rejected',
        lastMessageNumber: 1,
        registeredAt: isoTime,
        result: null,
        rejection: { code: 'recipient_blocked', message: 'Получатель заблокирован исполнителем' },
      },
    });
    expect((await emulator.state(key)).body).toMatchObject({ state: 'rejected' });
  });

  it('сумма выше лимита — отказ с лимитом в тексте; повтор возвращает тот же отказ', async () => {
    const key = randomUUID();

    const response = await emulator.attempt(key, attemptBody({ amountKopecks: 1_000_001 }));
    const repeat = await emulator.attempt(key, attemptBody({ attemptNumber: 2 }));

    expect(response.body).toMatchObject({
      outcome: 'rejected',
      operation: {
        state: 'rejected',
        rejection: {
          code: 'amount_over_limit',
          // Пробелы неразрывные: текст показывается людям как есть.
          message: 'Сумма выше лимита исполнителя: 10\u00a0000,00\u00a0₽',
        },
      },
    });
    expect(repeat.body).toEqual(response.body);
  });

  it('сумма, равная лимиту, принимается', async () => {
    const response = await emulator.attempt(
      randomUUID(),
      attemptBody({ amountKopecks: 1_000_000 }),
    );

    expect(response.body).toMatchObject({ outcome: 'receipt' });
  });

  it.each([
    ['тело не JSON', 'не json', 'text/plain'],
    ['сломанный JSON', '{"attemptId":', 'application/json'],
    ['нет полей', '{}', 'application/json'],
  ])(
    'запрос не разобран (%s) — 400 format_error, операция не регистрируется',
    async (_, body, type) => {
      const key = randomUUID();

      const response = await http(emulator.app)
        .post(`/v1/operations/${key}/attempts`)
        .set('Authorization', 'Bearer test-executor-token')
        .set('Content-Type', type)
        .send(body);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: 'format_error', message: someText });
      expect((await emulator.state(key)).status).toBe(404);
    },
  );

  it('сумма не в целых копейках — 400 format_error с названием поля', async () => {
    const body = attemptBody();
    body.payout.amountKopecks = 100.5;

    const response = await emulator.attempt(randomUUID(), body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: 'format_error' });
    expect((response.body as { message: string }).message).toContain('payout.amountKopecks');
  });

  it('ключ операции не UUID — 400 format_error', async () => {
    const response = await emulator.attempt('не-ключ', attemptBody());

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ error: 'format_error' });
  });
});

describe('Запрос состояния', () => {
  let emulator: TestEmulator;

  beforeAll(async () => {
    emulator = await startTestEmulator();
  });

  afterAll(async () => {
    await emulator.close();
  });

  it('по зарегистрированной операции — 200 с состоянием и номером последнего сообщения', async () => {
    const key = randomUUID();
    await emulator.attempt(key, attemptBody());

    const response = await emulator.state(key);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      operationKey: key,
      state: 'accepted',
      lastMessageNumber: 1,
      registeredAt: isoTime,
      result: null,
      rejection: null,
    });
  });

  it('по незнакомому ключу — 404 operation_not_found', async () => {
    const response = await emulator.state(randomUUID());

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'operation_not_found', message: 'Такой операции нет' });
  });
});

describe('Токен контракта', () => {
  let emulator: TestEmulator;

  beforeAll(async () => {
    emulator = await startTestEmulator();
  });

  afterAll(async () => {
    await emulator.close();
  });

  it.each([
    ['без токена', undefined],
    ['с чужим токеном', 'Bearer someone-else'],
  ])('попытка и запрос состояния %s — 401 unauthorized', async (_, authorization) => {
    const key = randomUUID();
    const attempt = http(emulator.app).post(`/v1/operations/${key}/attempts`);
    const state = http(emulator.app).get(`/v1/operations/${key}`);
    if (authorization) {
      attempt.set('Authorization', authorization);
      state.set('Authorization', authorization);
    }

    const responses = [await attempt.send(attemptBody()), await state];

    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: 'unauthorized', message: 'Неверный токен' });
    }
    expect((await emulator.state(key)).status).toBe(404);
  });
});
