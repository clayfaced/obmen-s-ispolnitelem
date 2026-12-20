import { randomUUID } from 'node:crypto';
import {
  type OperatorCounters,
  operatorCountersSchema,
  type OperatorQueue,
  operatorQueueSchema,
  QUEUE_GROUP_LIMIT,
  QUEUE_REASONS,
  type QueueItem,
  type QueueReason,
} from '@obmen/contracts';
import type { INestApplicationContext } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDatabase, type Database } from '../src/db/database.js';
import type { QueueRecordKind } from '../src/db/schema.generated.js';
import { QUEUE_REASONS as RULES_QUEUE_REASONS } from '../src/rules/index.js';
import { createWorkerApp } from '../src/worker-app.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { testSettings } from './support/settings.js';
import {
  operationState,
  receipt,
  type StubExecutor,
  startStubExecutor,
} from './support/stub-executor.js';
import { insertTask, type TaskSeed } from './support/task-seeds.js';
import { startTestApi, type TestApi } from './support/test-api.js';
import { UNTIL } from './support/wait.js';

/** Момент на `seconds` секунд раньше `from`. */
const before = (from: number, seconds: number) => new Date(from - seconds * 1000);

async function getQueue(api: TestApi, cookie: string): Promise<OperatorQueue> {
  const response = await http(api.app).get('/api/operator/queue').set('Cookie', cookie);
  expect(response.status).toBe(200);
  return operatorQueueSchema.parse(response.body);
}

async function getCounters(api: TestApi, cookie: string): Promise<OperatorCounters> {
  const response = await http(api.app).get('/api/operator/counters').set('Cookie', cookie);
  expect(response.status).toBe(200);
  return operatorCountersSchema.parse(response.body);
}

/** Запись очереди прямо в БД: так её создают ядро правил и сверка. */
async function insertRecord(
  db: Database,
  record: {
    kind: QueueRecordKind;
    task: number | null;
    operationKey: string;
    critical?: boolean;
    /** По умолчанию — описание. */
    summary?: string;
    description: string;
    createdAt: Date;
  },
): Promise<string> {
  const row = await db
    .insertInto('queue_records')
    .values({
      kind: record.kind,
      task_number: record.task,
      operation_key: record.operationKey,
      critical: record.critical ?? false,
      summary: record.summary ?? record.description,
      description: record.description,
      created_at: record.createdAt,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

/** «Отметить разобранным» так, как его запишет модуль действий: кто, когда, комментарий. */
async function resolveRecord(db: Database, id: string) {
  const operator = await db
    .selectFrom('users')
    .select('id')
    .where('login', '=', DEMO_LOGINS.operator)
    .executeTakeFirstOrThrow();
  await db
    .updateTable('queue_records')
    .set({ resolved_by: operator.id, resolved_at: new Date(), resolution_comment: 'Разобрано' })
    .where('id', '=', id)
    .execute();
}

describe('Очередь оператора', () => {
  describe('пустая', () => {
    let api: TestApi;
    let operator: string;

    beforeAll(async () => {
      api = await startTestApi();
      operator = await signIn(api.app, DEMO_LOGINS.operator);
    });

    afterAll(async () => {
      await api?.close();
    });

    it('все шесть групп по порядку, без элементов', async () => {
      const response = await http(api.app).get('/api/operator/queue').set('Cookie', operator);

      expect(response.status).toBe(200);
      expect(operatorQueueSchema.parse(response.body).groups).toEqual([
        { reason: 'slow_delivery', label: 'Долго не доставляется', total: 0, items: [] },
        { reason: 'no_result', label: 'Нет результата', total: 0, items: [] },
        { reason: 'format_error', label: 'Ошибка формата', total: 0, items: [] },
        { reason: 'contradiction', label: 'Противоречивые сведения', total: 0, items: [] },
        { reason: 'after_close', label: 'Сведения после закрытия', total: 0, items: [] },
        { reason: 'discrepancy', label: 'Расхождение по сверке', total: 0, items: [] },
      ]);
    });

    it('только для оператора: инициатор получает 403, без сессии — 401', async () => {
      const initiator = await signIn(api.app, DEMO_LOGINS.initiator);
      for (const path of ['/api/operator/queue', '/api/operator/counters']) {
        expect((await http(api.app).get(path).set('Cookie', initiator)).status).toBe(403);
        expect((await http(api.app).get(path)).status).toBe(401);
      }
    });

    it('счётчики — нули', async () => {
      expect(await getCounters(api, operator)).toEqual({
        queue: 0,
        byReason: {
          slow_delivery: 0,
          no_result: 0,
          format_error: 0,
          contradiction: 0,
          after_close: 0,
          discrepancy: 0,
        },
        unparsedMessages: 0,
      });
    });

    it('причины в контрактах — те же, что в ядре правил, в том же порядке', () => {
      expect(QUEUE_REASONS).toEqual(RULES_QUEUE_REASONS);
    });
  });

  /**
   * Набор заданий во всех причинах. Пороги: «Долго не доставляется» — 60 с, «Нет результата» —
   * 120 с; моменты начала технического состояния отсчитаны от запуска набора с запасом,
   * чтобы ход времени во время проверки ничего не менял.
   */
  describe('по набору заданий', () => {
    type Letter = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J' | 'K';
    let api: TestApi;
    let db: Database;
    let operator: string;
    let t0: number;
    const task = {} as Record<Letter, number>;
    const key = {} as Record<Letter, string>;
    const record = {} as Record<'e' | 'g' | 'h1' | 'h2' | 'j' | 'k' | 'x', string>;
    const unknownKey = randomUUID();

    beforeAll(async () => {
      api = await startTestApi({
        env: { SLOW_DELIVERY_AFTER_SECONDS: '60', NO_RESULT_AFTER_SECONDS: '120' },
      });
      db = createDatabase(api.databaseUrl);
      operator = await signIn(api.app, DEMO_LOGINS.operator);
      t0 = Date.now();

      const closedRules = {
        closed: true,
        closedAt: before(t0, 3600),
        closeReason: 'Подтверждено по телефону',
        everClosed: true,
      };
      // [техническое состояние, секунд в нём, поля правил поверх]
      const seeds: Record<Letter, [TaskSeed['state'], number, TaskSeed['rules']?]> = {
        A: ['awaiting_attempt', 30], // ещё не дольше порога
        B: ['awaiting_attempt', 300],
        C: ['awaiting_attempt', 61],
        D: ['awaiting_result', 60], // ещё не дольше порога
        // Квитанция пришла после закрытия, оператор возобновил доставку: результата нет.
        E: ['awaiting_result', 200, { everClosed: true }],
        F: ['stopped_format_error', 10],
        G: ['result_received', 600],
        // Закрыто, затем пришли квитанция и результат.
        H: ['result_received', 600, closedRules],
        I: ['closed_without_receipt', 3600],
        J: ['result_received', 600],
        K: ['rejection_received', 600],
      };
      for (const [letter, [state, seconds, rules]] of Object.entries(seeds) as Array<
        [Letter, (typeof seeds)[Letter]]
      >) {
        const since = before(t0, seconds).toISOString();
        task[letter] = await insertTask(db, {
          initiator: 'sokolova',
          recipientCode: 'RCP-001',
          amountKopecks: 1_000_00,
          state,
          createdAt: before(t0, 7200).toISOString(),
          updatedAt: since,
          rules,
        });
        const row = await db
          .selectFrom('tasks')
          .select('operation_key')
          .where('number', '=', task[letter])
          .executeTakeFirstOrThrow();
        key[letter] = row.operation_key;
      }

      const onTask = (letter: Letter) => ({ task: task[letter], operationKey: key[letter] });
      record.e = await insertRecord(db, {
        kind: 'after_close',
        ...onTask('E'),
        description: 'Квитанция после закрытия',
        createdAt: before(t0, 400),
      });
      record.g = await insertRecord(db, {
        kind: 'contradiction',
        ...onTask('G'),
        description: 'Второй итог: отказ',
        createdAt: before(t0, 50),
      });
      record.h1 = await insertRecord(db, {
        kind: 'after_close',
        ...onTask('H'),
        description: 'Квитанция после закрытия',
        createdAt: before(t0, 900),
      });
      record.h2 = await insertRecord(db, {
        kind: 'after_close',
        ...onTask('H'),
        description: 'Результат после закрытия',
        createdAt: before(t0, 600),
      });
      record.j = await insertRecord(db, {
        kind: 'contradiction',
        ...onTask('J'),
        description: 'Второй итог: отказ',
        createdAt: before(t0, 500),
      });
      await resolveRecord(db, record.j);
      record.k = await insertRecord(db, {
        kind: 'discrepancy',
        ...onTask('K'),
        critical: true,
        description: 'У нас «Отклонено», а исполнитель исполнил',
        createdAt: before(t0, 100),
      });
      record.x = await insertRecord(db, {
        kind: 'discrepancy',
        task: null,
        operationKey: unknownKey,
        summary: 'Операции нет у нас',
        description: 'Операции у нас нет',
        createdAt: before(t0, 700),
      });

      // Неразобранные сообщения: не разобрано и незнакомый ключ; разобранное приложением
      // и разобранное оператором не считаются.
      const operatorId = (
        await db
          .selectFrom('users')
          .select('id')
          .where('login', '=', DEMO_LOGINS.operator)
          .executeTakeFirstOrThrow()
      ).id;
      await db
        .insertInto('executor_messages')
        .values([
          { source: 'message', body: 'мусор', parse_result: 'unparsed' },
          { source: 'message', body: '{}', parse_result: 'unknown_key', operation_key: unknownKey },
          { source: 'message', body: '{}', parse_result: 'parsed', task_number: task.G },
          {
            source: 'message',
            body: 'мусор',
            parse_result: 'unparsed',
            resolved_by: operatorId,
            resolved_at: new Date(),
            resolution_comment: 'Разобрано',
          },
        ])
        .execute();
    });

    afterAll(async () => {
      await db?.destroy();
      await api?.close();
    });

    /** Элемент группы коротко: задание буквой, с какого момента в причине, записи. */
    function brief(item: QueueItem) {
      const letter = (Object.keys(task) as Letter[]).find((l) => task[l] === item.task?.number);
      return {
        task: letter ?? null,
        since: item.since,
        records: item.records.map((r) => r.description),
      };
    }

    async function briefQueue(): Promise<Record<QueueReason, { total: number; items: unknown[] }>> {
      const queue = await getQueue(api, operator);
      return Object.fromEntries(
        queue.groups.map((group) => [
          group.reason,
          { total: group.total, items: group.items.map(brief) },
        ]),
      ) as Record<QueueReason, { total: number; items: unknown[] }>;
    }

    const at = (seconds: number) => before(t0, seconds).toISOString();

    it('шесть групп: в причинах из состояния — задания дольше порога, в причинах-записях — неразобранные записи; внутри группы старые первыми', async () => {
      expect(await briefQueue()).toEqual({
        // С какого момента: начало технического состояния плюс порог.
        slow_delivery: {
          total: 2,
          items: [
            { task: 'B', since: at(240), records: [] },
            { task: 'C', since: at(1), records: [] },
          ],
        },
        no_result: { total: 1, items: [{ task: 'E', since: at(80), records: [] }] },
        // Ошибка формата — без порога.
        format_error: { total: 1, items: [{ task: 'F', since: at(10), records: [] }] },
        contradiction: {
          total: 1,
          items: [{ task: 'G', since: at(50), records: ['Второй итог: отказ'] }],
        },
        // Задание со всеми записями причины — один элемент с момента самой старой.
        after_close: {
          total: 2,
          items: [
            {
              task: 'H',
              since: at(900),
              records: ['Квитанция после закрытия', 'Результат после закрытия'],
            },
            { task: 'E', since: at(400), records: ['Квитанция после закрытия'] },
          ],
        },
        discrepancy: {
          total: 2,
          items: [
            { task: null, since: at(700), records: ['Операции у нас нет'] },
            { task: 'K', since: at(100), records: ['У нас «Отклонено», а исполнитель исполнил'] },
          ],
        },
      });
    });

    it('элемент: задание с версией карточки, получателем, суммой, статусом и техническим состоянием', async () => {
      const queue = await getQueue(api, operator);
      const [item] = queue.groups.find((g) => g.reason === 'slow_delivery')?.items ?? [];

      expect(item).toEqual({
        since: at(240),
        operationKey: key.B,
        task: {
          number: task.B,
          // Вставленное задание ещё не менялось; быстрое действие строки отправит эту версию.
          version: 1,
          recipient: {
            id: expect.any(Number) as unknown,
            code: 'RCP-001',
            name: expect.any(String) as unknown,
          },
          amountKopecks: 1_000_00,
          status: 'sending',
          statusLabel: 'Передаётся',
          techState: 'awaiting_attempt',
          techStateLabel: 'Ждёт попытки',
          techStateSince: at(300),
        },
        quickAction: {
          action: 'retry_now',
          label: 'Повторить сейчас',
          available: true,
          reason: null,
        },
        records: [],
      });
    });

    it('расхождение без задания показывается по ключу операции; запись — с критичностью', async () => {
      const queue = await getQueue(api, operator);
      const items = queue.groups.find((g) => g.reason === 'discrepancy')?.items ?? [];

      expect(items[0]).toEqual({
        since: at(700),
        operationKey: unknownKey,
        task: null,
        quickAction: null,
        records: [
          {
            id: record.x,
            kind: 'discrepancy',
            kindLabel: 'Расхождение по сверке',
            critical: false,
            summary: 'Операции нет у нас',
            description: 'Операции у нас нет',
            createdAt: at(700),
            reconciliationRun: null,
          },
        ],
      });
      expect(items[1]?.records[0]).toMatchObject({ id: record.k, critical: true });
    });

    it('быстрое действие строки — у причин из состояния, с доступностью от ядра правил; у причин-записей его нет', async () => {
      const queue = await getQueue(api, operator);
      const quick = Object.fromEntries(
        queue.groups.map((group) => [
          group.reason,
          group.items.map(
            (item) => item.quickAction && [item.quickAction.action, item.quickAction.available],
          ),
        ]),
      );

      expect(quick).toEqual({
        slow_delivery: [
          ['retry_now', true],
          ['retry_now', true],
        ],
        no_result: [['query_state', true]],
        format_error: [['retry_now', true]],
        contradiction: [null],
        after_close: [null, null],
        discrepancy: [null, null],
      });
    });

    it('счётчики: заданий по причинам, всего в очереди (задание в двух группах — один раз), неразобранных сообщений', async () => {
      expect(await getCounters(api, operator)).toEqual({
        // B, C, E, F, G, H, K и операция без задания.
        queue: 8,
        byReason: {
          slow_delivery: 2,
          no_result: 1,
          format_error: 1,
          contradiction: 1,
          after_close: 2,
          discrepancy: 2,
        },
        unparsedMessages: 2,
      });
    });

    // Последняя в наборе: меняет его.
    it('запись очереди видна, пока её не разобрали', async () => {
      await resolveRecord(db, record.g);
      await resolveRecord(db, record.h1);

      const queue = await briefQueue();
      expect(queue.contradiction).toEqual({ total: 0, items: [] });
      expect(queue.after_close.items).toEqual([
        { task: 'H', since: at(600), records: ['Результат после закрытия'] },
        { task: 'E', since: at(400), records: ['Квитанция после закрытия'] },
      ]);
      expect((await getCounters(api, operator)).byReason.contradiction).toBe(0);
    });
  });

  describe('большая группа', () => {
    let api: TestApi;
    let db: Database;
    let operator: string;

    beforeAll(async () => {
      api = await startTestApi();
      db = createDatabase(api.databaseUrl);
      operator = await signIn(api.app, DEMO_LOGINS.operator);
    });

    afterAll(async () => {
      await db?.destroy();
      await api?.close();
    });

    it(`отдаёт ${QUEUE_GROUP_LIMIT} самых старых элементов и число всех`, async () => {
      const t0 = Date.now();
      const count = QUEUE_GROUP_LIMIT + 1;
      // i-е задание и i-я запись — на i секунд моложе самого старого.
      const ages = Array.from({ length: count }, (_, i) => 1000 - i);
      await Promise.all(
        ages.map((age) =>
          insertTask(db, {
            initiator: 'sokolova',
            recipientCode: 'RCP-001',
            amountKopecks: 1_000_00,
            state: 'stopped_format_error',
            createdAt: before(t0, 7200).toISOString(),
            updatedAt: before(t0, age).toISOString(),
          }),
        ),
      );
      await Promise.all(
        ages.map((age) =>
          insertRecord(db, {
            kind: 'discrepancy',
            task: null,
            operationKey: randomUUID(),
            description: 'Операции у нас нет',
            createdAt: before(t0, age),
          }),
        ),
      );

      const queue = await getQueue(api, operator);
      for (const reason of ['format_error', 'discrepancy'] as const) {
        const group = queue.groups.find((g) => g.reason === reason);
        expect(group?.total).toBe(count);
        expect(group?.items.map((item) => item.since)).toEqual(
          ages.slice(0, QUEUE_GROUP_LIMIT).map((age) => before(t0, age).toISOString()),
        );
      }
      expect((await getCounters(api, operator)).queue).toBe(2 * count);
    });
  });

  /**
   * Причины из состояния во времени: задание доставляется фоновым процессом через заглушку
   * исполнителя, пороги — секунды, подмены часов нет.
   */
  describe('по порогам во времени', () => {
    let stub: StubExecutor;
    let stand: ExchangeStand;
    let worker: INestApplicationContext | undefined;
    let operator: string;

    beforeAll(async () => {
      stub = await startStubExecutor();
      stand = await startExchangeStand({
        executorUrl: stub.url,
        workers: 0,
        env: {
          SLOW_DELIVERY_AFTER_SECONDS: '2',
          NO_RESULT_AFTER_SECONDS: '4',
          RETRY_PAUSE_MIN_SECONDS: '1',
          RETRY_PAUSE_MAX_SECONDS: '1',
          FIRST_STATUS_QUERY_AFTER_SECONDS: '1',
          STATUS_QUERY_INTERVAL_MAX_SECONDS: '1',
        },
      });
      operator = await signIn(stand.api.app, DEMO_LOGINS.operator);
    });

    afterAll(async () => {
      await worker?.close();
      await stand?.close();
      await stub?.close();
    });

    /** Элемент задания в группе причины, если задание там есть. */
    async function itemIn(reason: QueueReason, number: number) {
      const queue = await getQueue(stand.api, operator);
      return queue.groups
        .find((group) => group.reason === reason)
        ?.items.find((item) => item.task?.number === number);
    }

    const plus = (iso: string, seconds: number) =>
      new Date(new Date(iso).getTime() + seconds * 1000).toISOString();

    it('задание попадает в «Долго не доставляется» и «Нет результата» после порога и уходит, когда сменилось техническое состояние', async () => {
      const task = await stand.createTask();
      const key = await stand.operationKey(task.number);
      let executor: 'unavailable' | 'accepted' | 'executed' = 'unavailable';
      stub.respond(key, (request) => {
        if (request.kind === 'attempt') {
          return executor === 'unavailable' ? { status: 503 } : receipt(key);
        }
        return {
          status: 200,
          body: operationState(key, executor === 'executed' ? 'executed' : 'accepted'),
        };
      });
      worker = await createWorkerApp(testSettings({ ...stand.workerEnv, LOG_LEVEL: 'warn' }));
      await worker.init();

      // Исполнитель недоступен: задание ждёт попытки дольше 2 с.
      const slow = await vi.waitFor(async () => {
        const item = await itemIn('slow_delivery', task.number);
        expect(item).toBeDefined();
        return item;
      }, UNTIL);
      expect(slow?.task?.techState).toBe('awaiting_attempt');
      expect(slow?.since).toBe(plus(slow?.task?.techStateSince ?? '', 2));
      expect(await getCounters(stand.api, operator)).toMatchObject({
        queue: 1,
        byReason: { slow_delivery: 1, no_result: 0 },
      });

      // Исполнитель принял задание: «Долго не доставляется» уходит, результата нет дольше 4 с.
      executor = 'accepted';
      await vi.waitFor(
        async () => expect(await itemIn('slow_delivery', task.number)).toBeUndefined(),
        UNTIL,
      );
      const noResult = await vi.waitFor(async () => {
        const item = await itemIn('no_result', task.number);
        expect(item).toBeDefined();
        return item;
      }, UNTIL);
      expect(noResult?.task?.techState).toBe('awaiting_result');
      expect(noResult?.since).toBe(plus(noResult?.task?.techStateSince ?? '', 4));
      expect(new Date(noResult?.task?.techStateSince ?? '').getTime()).toBeGreaterThan(
        new Date(slow?.since ?? '').getTime(),
      );

      // Результат получен запросом состояния: «Нет результата» уходит, очередь пуста.
      executor = 'executed';
      await vi.waitFor(
        async () => expect(await itemIn('no_result', task.number)).toBeUndefined(),
        UNTIL,
      );
      expect((await stand.card(task.number)).status).toBe('done');
      expect((await getCounters(stand.api, operator)).queue).toBe(0);
    });
  });
});
