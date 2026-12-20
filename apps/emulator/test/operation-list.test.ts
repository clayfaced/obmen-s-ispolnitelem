import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { expectResponseInContract } from './support/contract.js';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { http } from './support/http.js';
import { TEST_TOKEN } from './support/settings.js';
import { UNTIL } from './support/wait.js';

const LIST = '/v1/operations';

interface ListedOperation {
  operationKey: string;
  state: string;
  lastMessageNumber: number;
  registeredAt: string;
  result: { paymentDocumentNumber: string; executedAt: string } | null;
  rejection: { code: string; message: string } | null;
  executionCount: number;
}

interface OperationPage {
  items: ListedOperation[];
  nextCursor: string | null;
}

const payout = {
  recipient: { code: 'RCP-001', name: 'ООО «Северный ветер»' },
  amountKopecks: 1_250_000,
  purpose: 'Оплата по договору № 17',
};

/** Момент внутри дня `day` прошлого года: периоды проверок не пересекаются с «сейчас». */
const at = (day: string, time: string) => `${day}T${time}.000Z`;

function accepted(registeredAt: string) {
  return {
    operationKey: randomUUID(),
    ...payout,
    registeredAt,
    state: 'accepted',
    executeAt: null,
    attempts: [],
  };
}

describe('Список операций за период (контракт, часть 4)', () => {
  let emulator: TestEmulator;

  beforeAll(async () => {
    emulator = await startTestEmulator({ EXECUTION_DELAY_SECONDS: '0' });
  });

  afterEach(async () => {
    await emulator.consoleDelete('/faults');
  });

  afterAll(async () => {
    await emulator.close();
  });

  const list = (query: Record<string, string>) =>
    http(emulator.app).get(LIST).query(query).set('Authorization', `Bearer ${TEST_TOKEN}`);

  const page = async (query: Record<string, string>) => {
    const response = await list(query);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return response.body as OperationPage;
  };

  it('операции, зарегистрированные в периоде, — по времени регистрации, страницами по курсору', async () => {
    const day = '2025-03-10';
    const before = accepted(at('2025-03-09', '23:59:59'));
    const first = accepted(at(day, '00:00:00'));
    const executed = {
      operationKey: randomUUID(),
      ...payout,
      registeredAt: at(day, '09:15:00'),
      state: 'executed',
      result: { paymentDocumentNumber: '700100', executedAt: at(day, '09:15:10') },
      attempts: [],
    };
    const rejected = {
      operationKey: randomUUID(),
      ...payout,
      registeredAt: at(day, '12:00:00'),
      state: 'rejected',
      rejection: { code: 'recipient_blocked', message: 'Получатель заблокирован исполнителем' },
      attempts: [],
    };
    // Две операции в одну миллисекунду: курсор различает их по ключу.
    const sameMoment = [accepted(at(day, '18:30:00')), accepted(at(day, '18:30:00'))].sort((a, b) =>
      a.operationKey.localeCompare(b.operationKey),
    );
    const atEnd = accepted(at('2025-03-11', '00:00:00'));
    await emulator.consolePost('/operations/import', {
      operations: [atEnd, ...sameMoment, rejected, executed, first, before],
    });
    const period = {
      registeredFrom: at(day, '00:00:00'),
      registeredTo: at('2025-03-11', '00:00:00'),
    };

    const pages: OperationPage[] = [await page({ ...period, limit: '2' })];
    while (pages.at(-1)!.nextCursor !== null) {
      pages.push(await page({ ...period, limit: '2', cursor: pages.at(-1)!.nextCursor! }));
    }

    expect(pages.map((p) => p.items.length)).toEqual([2, 2, 1]);
    const items = pages.flatMap((p) => p.items);
    expect(items.map((item) => item.operationKey)).toEqual([
      first.operationKey,
      executed.operationKey,
      rejected.operationKey,
      sameMoment[0]!.operationKey,
      sameMoment[1]!.operationKey,
    ]);
    expect(items[0]).toEqual({
      operationKey: first.operationKey,
      state: 'accepted',
      lastMessageNumber: 1,
      registeredAt: first.registeredAt,
      result: null,
      rejection: null,
      executionCount: 0,
    });
    expect(items[1]).toMatchObject({
      state: 'executed',
      lastMessageNumber: 2,
      result: executed.result,
      executionCount: 1,
    });
    expect(items[2]).toMatchObject({
      state: 'rejected',
      rejection: rejected.rejection,
      executionCount: 0,
    });
    // Последняя страница неполная: курсора дальше нет.
    expect(pages.at(-1)!.nextCursor).toBeNull();
  });

  it('без лимита — до 100 операций на странице; пустой период — пустая страница', async () => {
    const day = '2025-04-01';
    const operations = Array.from({ length: 101 }, (_, i) =>
      accepted(new Date(Date.parse(at(day, '10:00:00')) + i * 1000).toISOString()),
    );
    await emulator.consolePost('/operations/import', { operations });

    const firstPage = await page({
      registeredFrom: at(day, '00:00:00'),
      registeredTo: at(day, '23:00:00'),
    });
    const empty = await page({
      registeredFrom: at(day, '00:00:00'),
      registeredTo: at(day, '09:00:00'),
    });

    expect(firstPage.items).toHaveLength(100);
    expect(firstPage.nextCursor).not.toBeNull();
    expect(empty).toEqual({ items: [], nextCursor: null });
  });

  it('счётчик исполнений: исполнитель без защиты от повторов исполнил операцию дважды', async () => {
    const key = randomUUID();
    const from = new Date(Date.now() - 1000).toISOString();
    await emulator.attempt(key, attemptBody());
    await expect
      .poll(async () => ((await emulator.state(key)).body as { state: string }).state, UNTIL)
      .toBe('executed');
    await emulator.consolePost('/faults', { kind: 'no_idempotency', operationKey: key });
    await emulator.attempt(key, attemptBody({ attemptNumber: 2 }));

    const listed = await page({
      registeredFrom: from,
      registeredTo: new Date(Date.now() + 60_000).toISOString(),
    });

    expect(listed.items.find((item) => item.operationKey === key)).toMatchObject({
      state: 'executed',
      executionCount: 2,
    });
  });

  it.each([
    ['без начала периода', { registeredTo: at('2025-01-02', '00:00:00') }],
    ['без конца периода', { registeredFrom: at('2025-01-01', '00:00:00') }],
    [
      'конец периода не позже начала',
      { registeredFrom: at('2025-01-02', '00:00:00'), registeredTo: at('2025-01-02', '00:00:00') },
    ],
    [
      'время без пояса',
      { registeredFrom: '2025-01-01T00:00:00', registeredTo: at('2025-01-02', '00:00:00') },
    ],
    [
      'лимит больше 1000',
      {
        registeredFrom: at('2025-01-01', '00:00:00'),
        registeredTo: at('2025-01-02', '00:00:00'),
        limit: '1001',
      },
    ],
    [
      'лимит 0',
      {
        registeredFrom: at('2025-01-01', '00:00:00'),
        registeredTo: at('2025-01-02', '00:00:00'),
        limit: '0',
      },
    ],
    [
      'чужой курсор',
      {
        registeredFrom: at('2025-01-01', '00:00:00'),
        registeredTo: at('2025-01-02', '00:00:00'),
        cursor: 'abc',
      },
    ],
  ])('%s — 400 format_error', async (_case, query) => {
    const response = await list(query);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: 'format_error',
      message: expect.stringMatching(/\S/) as string,
    });
  });

  it('ответы списка соответствуют описанию контракта', async () => {
    const period = {
      registeredFrom: at('2025-03-10', '00:00:00'),
      registeredTo: at('2025-03-11', '00:00:00'),
    };
    await emulator.consolePost('/faults', { kind: 'unavailable', count: 1 });
    const responses = [
      await list(period),
      await list(period),
      await list({ registeredFrom: 'вчера', registeredTo: 'сегодня' }),
      await http(emulator.app).get(LIST).query(period),
    ];

    expect(responses.map((r) => r.status)).toEqual([503, 200, 400, 401]);
    for (const response of responses) expectResponseInContract('get', LIST, response);
  });
});
