import type { INestApplicationContext } from '@nestjs/common';
import {
  apiErrorSchema,
  type JournalEntry,
  operatorQueueSchema,
  queryStateResultSchema,
  type TaskStatus,
  type TechState,
} from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorkerApp } from '../src/worker-app.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { testSettings } from './support/settings.js';
import { operationState, type StubExecutor, startStubExecutor } from './support/stub-executor.js';
import { insertTask } from './support/task-seeds.js';
import { UNTIL } from './support/wait.js';

const NOT_FOUND = { status: 404, body: { error: 'operation_not_found' } } as const;

/** Запросы состояния из журнала обмена: кто запросил и с каким исходом. */
function queriesOf(journal: readonly JournalEntry[]) {
  return journal.flatMap((entry) =>
    entry.type === 'status_query'
      ? [{ id: entry.id, by: entry.initiatedBy, outcome: entry.outcome }]
      : [],
  );
}

/**
 * Уровень 2: «Запросить состояние» (ADR-0009, ADR-0016) — действие оператора, которое зовёт
 * исполнителя прямо в запросе. Общий порядок проверок — до вызова, вызов — вне транзакции, ответ
 * применяется по общим правилам; в ответе новая карточка и итог запроса. Исполнитель — заглушка:
 * ответы задаёт проверка.
 */
describe('Действия оператора: «Запросить состояние»', () => {
  let stub: StubExecutor;
  let stand: ExchangeStand;
  let otherOperator: string;
  let worker: INestApplicationContext | null = null;
  let seeded = 0;

  beforeAll(async () => {
    stub = await startStubExecutor();
    stand = await startExchangeStand({ executorUrl: stub.url, workers: 0 });
    otherOperator = await signIn(stand.api.app, DEMO_LOGINS.otherOperator);
  });

  afterEach(async () => {
    await worker?.close();
    worker = null;
  });

  afterAll(async () => {
    await stand?.close();
    await stub?.close();
  });

  /** Задание в нужном состоянии прямо в БД: фонового процесса нет, его никто не возьмёт. */
  async function seedTask(state: TaskStatus | TechState, at = new Date()): Promise<number> {
    return insertTask(stand.db, {
      initiator: DEMO_LOGINS.initiator,
      recipientCode: 'RCP-002',
      amountKopecks: 700_00 + seeded++,
      state,
      createdAt: at.toISOString(),
      updatedAt: at.toISOString(),
    });
  }

  function queryState(number: number, body: unknown, cookie = stand.operator) {
    return http(stand.api.app)
      .post(`/api/operator/tasks/${number}/query-state`)
      .set('Cookie', cookie)
      .send(body as object);
  }

  /** Журнал действий задания с логином автора: его API для одного задания ещё не отдаёт. */
  function auditOf(number: number) {
    return stand.db
      .selectFrom('audit_log as a')
      .leftJoin('users as u', 'u.id', 'a.actor_id')
      .select(['a.action', 'a.summary', 'u.login'])
      .where('a.task_number', '=', number)
      .orderBy('a.id')
      .execute();
  }

  it('у исполнителя результат: сведения применены, задание «Выполнено»; в ответе новая карточка и итог, запрос — в журнале обмена и журнале действий от оператора', async () => {
    const number = await seedTask('accepted');
    const before = await stand.operatorCard(number);
    const key = before.operationKey;
    stub.respond(key, () => ({ status: 200, body: operationState(key, 'executed') }));

    const response = await queryState(number, { version: before.version });

    expect(response.status).toBe(200);
    const { card, query } = queryStateResultSchema.parse(response.body);
    expect(query).toEqual({
      outcome: 'info_received',
      text: 'Сведения получены: результат — применено',
    });
    expect(card).toMatchObject({
      number,
      status: 'done',
      techState: 'result_received',
      version: before.version + 1,
      infoSource: 'status_query',
      result: { paymentDocument: 'ПП-000123' },
      nextAction: null,
    });
    expect(stub.received(key, 'status_query')).toHaveLength(1);
    expect(card.journal.filter((entry) => entry.type === 'status_query')).toMatchObject([
      { initiatedBy: 'operator', actor: { name: 'Олег Миронов' }, outcome: 'info_received' },
    ]);
    // Запрос — от оператора; выплату, которую он узнал, сообщила Система: это факт исполнителя.
    expect(await auditOf(number)).toEqual([
      {
        action: 'status_query',
        summary: 'Запрос состояния: сведения получены — применено',
        login: DEMO_LOGINS.operator,
      },
      expect.objectContaining({ action: 'result', login: null }),
    ]);
  });

  it.each(['stopped_format_error', 'accepted'] as const)(
    '«такой операции нет» по незакрытому заданию (%s): статус, версия и расписание прежние, запрос записан',
    async (state) => {
      const number = await seedTask(state);
      const before = await stand.operatorCard(number);
      stub.respond(before.operationKey, () => NOT_FOUND);

      const response = await queryState(number, { version: before.version });

      expect(response.status).toBe(200);
      const { card, query } = queryStateResultSchema.parse(response.body);
      expect(query).toEqual({ outcome: 'not_found', text: 'Такой операции у исполнителя нет' });
      expect(card).toMatchObject({
        status: before.status,
        techState: before.techState,
        version: before.version,
        nextAction: before.nextAction,
        notFoundFinalAt: null,
      });
      expect(queriesOf(card.journal)).toMatchObject([{ by: 'operator', outcome: 'not_found' }]);
    },
  );

  it('закрытое задание без квитанции и без попыток: «такой операции нет» окончательно, запросов больше нет', async () => {
    const number = await seedTask('closed');
    const before = await stand.operatorCard(number);
    expect(before.nextAction?.kind).toBe('status_query');
    stub.respond(before.operationKey, () => NOT_FOUND);

    const response = await queryState(number, { version: before.version });

    expect(response.status).toBe(200);
    const { card, query } = queryStateResultSchema.parse(response.body);
    expect(query).toEqual({
      outcome: 'not_found_final',
      text: 'Такой операции у исполнителя нет — ответ окончательный, запросы прекращены',
    });
    expect(card).toMatchObject({ status: 'closed', nextAction: null });
    expect(card.notFoundFinalAt).not.toBeNull();
  });

  it('исполнитель недоступен: итог «Исполнитель недоступен», запрос записан временным сбоем, задание прежнее', async () => {
    const number = await seedTask('accepted');
    const before = await stand.operatorCard(number);
    stub.respond(before.operationKey, () => ({ status: 503, body: { error: 'unavailable' } }));

    const response = await queryState(number, { version: before.version });

    expect(response.status).toBe(200);
    const { card, query } = queryStateResultSchema.parse(response.body);
    expect(query).toEqual({ outcome: 'temporary_failure', text: 'Исполнитель недоступен' });
    expect(card).toMatchObject({
      status: 'accepted',
      version: before.version,
      nextAction: before.nextAction,
    });
    expect(card.journal.filter((entry) => entry.type === 'status_query')).toMatchObject([
      {
        initiatedBy: 'operator',
        outcome: 'temporary_failure',
        failureDetail: expect.any(String) as unknown,
      },
    ]);
  });

  it('ответ не разобран: итог об этом, текст ответа — в строке запроса журнала обмена', async () => {
    const number = await seedTask('accepted');
    const before = await stand.operatorCard(number);
    stub.respond(before.operationKey, () => ({ status: 200, body: '{"state": "execu' }));

    const response = await queryState(number, { version: before.version });

    expect(response.status).toBe(200);
    const { card, query } = queryStateResultSchema.parse(response.body);
    expect(query).toEqual({
      outcome: 'unparsed',
      text: 'Ответ исполнителя не разобран — он среди неразобранных сообщений',
    });
    expect(card.status).toBe('accepted');
    expect(card.journal.filter((entry) => entry.type === 'status_query')).toMatchObject([
      {
        initiatedBy: 'operator',
        outcome: 'unparsed',
        unparsedResponse: { messageId: expect.any(String) as unknown, body: '{"state": "execu' },
      },
    ]);
  });

  it('быстрое действие из строки «Нет результата»: версия строки принимается; если задание с тех пор изменилось — 409, исполнителя не зовут', async () => {
    const longAgo = new Date(Date.now() - 10 * 60_000);
    const [seen, other] = [
      await seedTask('accepted', longAgo),
      await seedTask('accepted', longAgo),
    ];
    const queue = operatorQueueSchema.parse(
      (await http(stand.api.app).get('/api/operator/queue').set('Cookie', stand.operator)).body,
    );
    const noResult = queue.groups.find((group) => group.reason === 'no_result')?.items ?? [];
    const rowOf = (number: number) => noResult.find((item) => item.task?.number === number);
    expect(rowOf(seen)).toMatchObject({ quickAction: { action: 'query_state', available: true } });
    for (const number of [seen, other]) {
      const key = rowOf(number)!.operationKey;
      stub.respond(key, () => ({ status: 200, body: operationState(key, 'executed') }));
    }
    // Пока оператор смотрел на строку, другой оператор уже узнал итог.
    const otherRow = rowOf(other)!.task!;
    expect((await queryState(other, { version: otherRow.version }, otherOperator)).status).toBe(
      200,
    );

    const fresh = await queryState(seen, { version: rowOf(seen)!.task!.version });
    const stale = await queryState(other, { version: otherRow.version });

    expect(fresh.status).toBe(200);
    expect(stale.status).toBe(409);
    const error = apiErrorSchema.parse(stale.body);
    expect(error.code).toBe('task_changed');
    expect(error.message).toMatch(
      /^Задание изменилось: Запрос состояния: сведения получены — применено; /,
    );
    expect(stub.received(rowOf(other)!.operationKey, 'status_query')).toHaveLength(1);
  });

  it('запрос проверяется до вызова исполнителя: тело с версией карточки, задание существует, роль оператора, JSON', async () => {
    const number = await seedTask('accepted');
    const { operationKey, version } = await stand.operatorCard(number);

    const noVersion = await queryState(number, {});
    const missing = await queryState(2_000_000_000, { version: 1 });
    const initiator = await queryState(number, { version }, stand.initiator);
    const form = await http(stand.api.app)
      .post(`/api/operator/tasks/${number}/query-state`)
      .set('Cookie', stand.operator)
      .type('form')
      .send(`version=${version}`);

    expect(noVersion.status).toBe(400);
    expect(apiErrorSchema.parse(noVersion.body).message).toBe('Версия карточки — целое число от 1');
    expect([missing.status, initiator.status, form.status]).toEqual([404, 403, 415]);
    expect(stub.received(operationKey)).toEqual([]);
  });

  it('вызов исполнителя идёт вне транзакции: пока исполнитель отвечает, сообщение о результате применяется сразу, а тот же результат в ответе — повтор', async () => {
    const number = await seedTask('accepted');
    const before = await stand.operatorCard(number);
    const key = before.operationKey;
    const gate = Promise.withResolvers<void>();
    stub.respond(key, () => ({
      status: 200,
      body: operationState(key, 'executed'),
      until: gate.promise,
    }));

    const queried = queryState(number, { version: before.version }).then((response) => response);
    try {
      await vi.waitFor(() => expect(stub.received(key, 'status_query')).toHaveLength(1), UNTIL);
      await stand.sendMessage({
        operationKey: key,
        messageNumber: 2,
        kind: 'result',
        result: { paymentDocumentNumber: 'ПП-000123', executedAt: new Date().toISOString() },
      });
      expect((await stand.operatorCard(number)).status).toBe('done');
    } finally {
      gate.resolve();
    }

    const response = await queried;
    expect(response.status).toBe(200);
    const { card, query } = queryStateResultSchema.parse(response.body);
    expect(query).toEqual({
      outcome: 'info_received',
      text: 'Сведения получены: результат — повтор',
    });
    expect(card.infoSource).toBe('message');
  });

  it('одновременный автоматический запрос не мешает: оба записаны, у второго сведения — повтор, фоновый процесс дописывает свой исход', async () => {
    const number = await seedTask('accepted');
    const before = await stand.operatorCard(number);
    const key = before.operationKey;
    const gate = Promise.withResolvers<void>();
    stub.respond(key, (request) => ({
      status: 200,
      body: operationState(key, 'executed'),
      // Первый запрос — автоматический: его ответ ждёт, пока оператор не узнает итог сам.
      until: request.n === 1 ? gate.promise : undefined,
    }));
    worker = await createWorkerApp(testSettings({ ...stand.workerEnv, LOG_LEVEL: 'error' }));
    await worker.init();

    let response;
    try {
      await vi.waitFor(() => expect(stub.received(key, 'status_query')).toHaveLength(1), UNTIL);
      response = await queryState(number, { version: before.version });
    } finally {
      gate.resolve();
    }

    expect(response.status).toBe(200);
    const { card, query } = queryStateResultSchema.parse(response.body);
    expect(query.text).toBe('Сведения получены: результат — применено');
    // Аренда фонового процесса не тронута: его обмен ещё в пути.
    expect(card).toMatchObject({ status: 'done', exchangeInProgress: true });
    const settled = await vi.waitFor(async () => {
      const current = await stand.operatorCard(number);
      expect(current.exchangeInProgress).toBe(false);
      return current;
    }, UNTIL);
    const queries = queriesOf(settled.journal);
    expect(queries).toMatchObject([
      { by: 'system', outcome: 'info_received' },
      { by: 'operator', outcome: 'info_received' },
    ]);
    const verdicts = settled.journal.flatMap((entry) =>
      entry.type === 'info' ? [[entry.statusQueryId, entry.verdict]] : [],
    );
    expect(verdicts).toEqual([
      [queries[1]?.id, 'applied'],
      [queries[0]?.id, 'duplicate'],
    ]);
    expect(settled.version).toBe(card.version);
  });
});
