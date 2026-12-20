import { randomUUID } from 'node:crypto';
import {
  apiErrorSchema,
  auditListSchema,
  type ReconciliationRun,
  reconciliationRunSchema,
  type TaskStatus,
} from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS } from './support/session.js';
import { operationState, type StubExecutor, startStubExecutor } from './support/stub-executor.js';
import { insertTask } from './support/task-seeds.js';

const RUNS = '/api/operator/reconciliations';

/**
 * Уровень 2: сверка (ADR-0009) — `POST` и `GET /api/operator/reconciliations` на настоящем
 * PostgreSQL с заглушкой исполнителя: какой список операций приложение запрашивает, что делает,
 * если исполнитель не ответил, как показывает прерванный запуск, права и формат запроса.
 * Категории на настоящем эмуляторе — `reconciliation-exchange.test.ts`.
 */
describe('Сверка: запуск и страница запуска', () => {
  let stub: StubExecutor;
  let stand: ExchangeStand;
  let seeded = 0;

  beforeAll(async () => {
    stub = await startStubExecutor();
    // Срок попытки 60 с и запас 5 с — пороги стенда.
    stand = await startExchangeStand({ executorUrl: stub.url, workers: 0 });
  });

  afterEach(() => {
    stub.respondToList(() => ({ status: 200, body: { items: [], nextCursor: null } }));
  });

  afterAll(async () => {
    await stand?.close();
    await stub?.close();
  });

  /** Задание прямо в БД: фоновых процессов на стенде нет, срока следующего действия тоже. */
  async function seedTask(state: TaskStatus, createdAt: string) {
    const number = await insertTask(stand.db, {
      initiator: DEMO_LOGINS.initiator,
      recipientCode: 'RCP-003',
      amountKopecks: 500_00 + seeded++,
      state,
      createdAt,
      updatedAt: createdAt,
      rules: { nextActionAt: null },
    });
    return { number, operationKey: await stand.operationKey(number) };
  }

  function start(body: unknown, cookie: string | null = stand.operator) {
    const request = http(stand.api.app).post(RUNS);
    return (cookie === null ? request : request.set('Cookie', cookie)).send(body as object);
  }

  async function reconcile(from: string, to: string): Promise<ReconciliationRun> {
    const response = await start({ from, to });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return reconciliationRunSchema.parse(response.body);
  }

  it('у исполнителя — список за период, расширенный на срок попытки с запасом, все страницы по курсору', async () => {
    const from = '2026-03-02T00:00:00.000Z';
    const to = '2026-03-03T00:00:00.000Z';
    const foreign = [randomUUID(), randomUUID()];
    stub.respondToList(({ query }) => ({
      status: 200,
      body:
        query.get('cursor') === null
          ? {
              items: [{ ...operationState(foreign[0]!, 'executed'), executionCount: 1 }],
              nextCursor: 'страница-2',
            }
          : {
              items: [{ ...operationState(foreign[1]!, 'accepted'), executionCount: 0 }],
              nextCursor: null,
            },
    }));
    const before = stub.listRequests.length;

    const run = await reconcile(from, to);

    const requests = stub.listRequests.slice(before).map(({ query }) => Object.fromEntries(query));
    expect(requests).toEqual([
      { registeredFrom: from, registeredTo: '2026-03-03T00:01:05.000Z', limit: '1000' },
      {
        registeredFrom: from,
        registeredTo: '2026-03-03T00:01:05.000Z',
        limit: '1000',
        cursor: 'страница-2',
      },
    ]);
    expect(run).toMatchObject({
      state: 'completed',
      stateLabel: 'Завершена',
      error: null,
      from,
      to,
      taskCount: 0,
      operationCount: 2,
    });
    expect(run.mismatches.map((m) => [m.operationKey, m.category, m.taskNumber])).toEqual([
      [foreign[0], 'unknown_operation', null],
      [foreign[1], 'unknown_operation', null],
    ]);
  });

  it('операции нет в списке — перед расхождением приложение спрашивает исполнителя по ключу', async () => {
    const createdAt = '2026-03-10T09:00:00.000Z';
    const registeredLater = await seedTask('accepted', createdAt);
    const lost = await seedTask('accepted', createdAt);
    const sending = await seedTask('sending', createdAt);
    stub.respond(registeredLater.operationKey, () => ({
      status: 200,
      body: operationState(registeredLater.operationKey, 'accepted'),
    }));
    stub.respond(lost.operationKey, () => ({
      status: 404,
      body: { error: 'operation_not_found', message: 'Такой операции нет' },
    }));

    const run = await reconcile('2026-03-10T00:00:00.000Z', '2026-03-11T00:00:00.000Z');

    expect(run.taskCount).toBe(3);
    expect(run.totals).toMatchObject({ match: 2, receipt_missing: 1 });
    expect(run.mismatches).toEqual([
      expect.objectContaining({
        category: 'receipt_missing',
        critical: false,
        taskNumber: lost.number,
        operationKey: lost.operationKey,
        summary: 'Выплаты не будет · у исполнителя операции нет',
        ours: expect.objectContaining({
          status: 'accepted',
          statusLabel: 'Принято исполнителем',
        }) as unknown,
        theirs: null,
      }),
    ]);
    // Задание без сведений, которого у исполнителя нет, совпадает: спрашивать незачем.
    expect(stub.received(sending.operationKey)).toEqual([]);
    expect(stub.received(registeredLater.operationKey, 'status_query')).toHaveLength(1);
  });

  it('исполнитель не отдал список — запуск «не завершён», причина видна, задания не тронуты', async () => {
    const task = await seedTask('accepted', '2026-03-20T09:00:00.000Z');
    const versionBefore = (await stand.operatorCard(task.number)).version;
    stub.respondToList(() => ({
      status: 503,
      body: { error: 'unavailable', message: 'Исполнитель недоступен' },
    }));

    const run = await reconcile('2026-03-20T00:00:00.000Z', '2026-03-21T00:00:00.000Z');

    expect(run).toMatchObject({
      state: 'failed',
      stateLabel: 'Не завершена',
      error:
        'Исполнитель не отдал список операций: ответ 503: unavailable — Исполнитель недоступен',
      totals: null,
      taskCount: null,
      mismatches: [],
    });
    expect(run.finishedAt).not.toBeNull();
    expect((await stand.operatorCard(task.number)).version).toBe(versionBefore);

    const journal = auditListSchema
      .parse(
        (
          await http(stand.api.app)
            .get('/api/operator/audit?kind=reconciliation&size=100')
            .set('Cookie', stand.operator)
        ).body,
      )
      .items.filter((entry) => entry.reconciliationRunId === run.id);
    expect(journal.map((entry) => [entry.actor?.name, entry.object, entry.text])).toEqual([
      [
        'Олег Миронов',
        'reconciliation_run',
        [
          'Сверка не завершена: исполнитель не отдал список операций: ответ 503: unavailable — Исполнитель недоступен',
        ],
      ],
      ['Олег Миронов', 'reconciliation_run', ['Сверка запущена']],
    ]);
  });

  it('страница запуска отдаёт то же, что ответ на запуск; чужой идентификатор — 404', async () => {
    const run = await reconcile('2026-04-01T00:00:00.000Z', '2026-04-02T00:00:00.000Z');

    const read = await http(stand.api.app).get(`${RUNS}/${run.id}`).set('Cookie', stand.operator);
    const missing = await http(stand.api.app)
      .get(`${RUNS}/999999999`)
      .set('Cookie', stand.operator);
    const notAnId = await http(stand.api.app).get(`${RUNS}/abc`).set('Cookie', stand.operator);

    expect(read.status).toBe(200);
    expect(reconciliationRunSchema.parse(read.body)).toEqual(run);
    expect(run.startedBy.name).toBe('Олег Миронов');
    expect(run.totals).toEqual({
      match: 0,
      applied: 0,
      done_mismatch: 0,
      rejected_executed: 0,
      rejected_accepted: 0,
      receipt_missing: 0,
      unknown_operation: 0,
      executed_twice: 0,
      already_resolved: 0,
    });
    for (const response of [missing, notAnId]) {
      expect(response.status).toBe(404);
      expect(apiErrorSchema.parse(response.body)).toMatchObject({
        code: 'not_found',
        message: 'Запуск сверки не найден',
      });
    }
  });

  it('запуск, который «идёт» дольше 10 минут, показывается прерванным', async () => {
    const operator = await stand.db
      .selectFrom('users')
      .select('id')
      .where('login', '=', DEMO_LOGINS.operator)
      .executeTakeFirstOrThrow();
    // Процесс, который вёл сверку, остановился: запуск остался в состоянии «идёт».
    const insertRun = async (minutesAgo: number) =>
      (
        await stand.db
          .insertInto('reconciliation_runs')
          .values({
            started_by: operator.id,
            started_at: new Date(Date.now() - minutesAgo * 60_000),
            period_from: new Date('2026-05-01T00:00:00Z'),
            period_to: new Date('2026-05-02T00:00:00Z'),
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    const stale = await insertRun(11);
    const fresh = await insertRun(9);

    const read = async (id: string) =>
      reconciliationRunSchema.parse(
        (await http(stand.api.app).get(`${RUNS}/${id}`).set('Cookie', stand.operator)).body,
      );

    expect(await read(stale)).toMatchObject({ state: 'interrupted', stateLabel: 'Прервана' });
    expect(await read(fresh)).toMatchObject({ state: 'running', stateLabel: 'Идёт' });
  });

  it('неверный период — 400 с полем и объяснением', async () => {
    const cases: Array<[object, string, string]> = [
      [{ to: '2026-03-02T00:00:00Z' }, 'from', 'Укажите начало периода'],
      [{ from: '2026-03-02T00:00:00Z' }, 'to', 'Укажите конец периода'],
      [
        { from: '2026-03-02', to: '2026-03-03T00:00:00Z' },
        'from',
        'Начало периода — дата и время ISO 8601 с поясом',
      ],
      [
        { from: '2026-03-02T00:00:00Z', to: '2026-03-02T00:00:00Z' },
        'to',
        'Конец периода должен быть позже начала',
      ],
    ];
    for (const [body, path, message] of cases) {
      const response = await start(body);

      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(apiErrorSchema.parse(response.body)).toMatchObject({
        code: 'validation_error',
        details: { issues: [{ path: [path], message }] },
      });
    }
  });

  it('без сессии — 401, инициатор — 403, не JSON — 415', async () => {
    const body = { from: '2026-03-02T00:00:00Z', to: '2026-03-03T00:00:00Z' };

    const anonymous = await start(body, null);
    const initiator = await start(body, stand.initiator);
    const initiatorRead = await http(stand.api.app).get(`${RUNS}/1`).set('Cookie', stand.initiator);
    const form = await http(stand.api.app)
      .post(RUNS)
      .set('Cookie', stand.operator)
      .type('form')
      .send(body);

    expect([anonymous.status, initiator.status, initiatorRead.status, form.status]).toEqual([
      401, 403, 403, 415,
    ]);
  });
});
