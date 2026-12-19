import { randomUUID } from 'node:crypto';
import {
  apiErrorSchema,
  initiatorCountersSchema,
  initiatorTaskListSchema,
  TASK_STATUS_LABELS,
  type TaskStatus,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/db/database.js';
import { createTask, type TaskRules } from '../src/rules/index.js';
import { taskRulesToRow } from '../src/tasks/task-row.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { startTestApi, type TestApi } from './support/test-api.js';

/** Третий инициатор: у него много заданий для проверки страниц. */
const PAGING_INITIATOR = 'kovaleva';

/** Задание с нужным статусом, суммой и временем, вставленное прямо в БД. */
interface TaskSeed {
  initiator: string;
  recipientCode: string;
  amountKopecks: number;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
  replaces?: number;
}

/** Поля правил, которые дают статус: результат, отказ, закрытие или квитанция. */
function rulesFor(status: TaskStatus, at: Date): TaskRules {
  const rules = createTask(at);
  switch (status) {
    case 'sending':
      return rules;
    case 'accepted':
      return { ...rules, infoKind: 'receipt', infoSeq: 1, infoSource: 'message', receiptAt: at };
    case 'done':
      return {
        ...rules,
        infoKind: 'result',
        infoSeq: 2,
        infoSource: 'message',
        receiptAt: at,
        paymentDocument: 'ПД-1',
        executedAt: at,
      };
    case 'rejected':
      return {
        ...rules,
        infoKind: 'rejection',
        infoSeq: 1,
        infoSource: 'message',
        rejectionCode: 'amount_over_limit',
        rejectionText: 'Сумма больше лимита',
      };
    case 'closed':
      return {
        ...rules,
        closed: true,
        closedAt: at,
        closeReason: 'Подтверждено по телефону',
        everClosed: true,
      };
  }
}

async function insertTask(db: Database, seed: TaskSeed): Promise<number> {
  const user = await db
    .selectFrom('users')
    .select('id')
    .where('login', '=', seed.initiator)
    .executeTakeFirstOrThrow();
  const recipient = await db
    .selectFrom('recipients')
    .select('id')
    .where('code', '=', seed.recipientCode)
    .executeTakeFirstOrThrow();
  const row = await db
    .insertInto('tasks')
    .values({
      operation_key: randomUUID(),
      initiator_id: user.id,
      recipient_id: recipient.id,
      amount_kopecks: String(seed.amountKopecks),
      purpose: 'Оплата по договору',
      submission_key: randomUUID(),
      replaces_number: seed.replaces ?? null,
      created_at: new Date(seed.createdAt),
      updated_at: new Date(seed.updatedAt),
      ...taskRulesToRow(rulesFor(seed.status, new Date(seed.updatedAt))),
    })
    .returning('number')
    .executeTakeFirstOrThrow();
  return row.number;
}

describe('«Мои задания»: список и счётчик инициатора', () => {
  let api: TestApi;
  let initiator: string;
  let otherInitiator: string;
  let pagingInitiator: string;
  let operator: string;
  /** Номера своих заданий по буквам набора. */
  const mine: Record<'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G', number> = {
    A: 0,
    B: 0,
    C: 0,
    D: 0,
    E: 0,
    F: 0,
    G: 0,
  };
  const others: number[] = [];

  beforeAll(async () => {
    api = await startTestApi();
    const db = createDatabase(api.databaseUrl);
    try {
      const me = DEMO_LOGINS.initiator;
      const seed = (
        recipientCode: string,
        amountKopecks: number,
        status: TaskStatus,
        createdAt: string,
        updatedAt: string,
        replaces?: number,
      ) =>
        insertTask(db, {
          initiator: me,
          recipientCode,
          amountKopecks,
          status,
          createdAt: `2026-11-${createdAt}T10:00:00Z`,
          updatedAt: `2026-11-${updatedAt}T10:00:00Z`,
          replaces,
        });
      // RCP-001 «Северный ветер», RCP-002 «Речные линии», RCP-003 «Тёплый дом»,
      // RCP-009 «Полярная звезда», RCP-026 «Северное сияние».
      mine.A = await seed('RCP-001', 1_000_00, 'sending', '01', '01');
      mine.B = await seed('RCP-002', 250_50, 'accepted', '02', '05');
      mine.C = await seed('RCP-003', 99_999_99, 'done', '03', '04');
      mine.D = await seed('RCP-001', 5_00, 'rejected', '10', '12');
      mine.E = await seed('RCP-009', 700_00, 'rejected', '15', '16');
      // F — исправленное задание, которое заменяет E: E больше не требует действия.
      mine.F = await seed('RCP-009', 700_00, 'sending', '16', '17', mine.E);
      mine.G = await seed('RCP-026', 12_345_00, 'closed', '20', '21');

      // Чужие задания: тот же получатель, изменены позже всех своих, два «Отклонено».
      for (const status of ['rejected', 'rejected', 'done'] as const) {
        others.push(
          await insertTask(db, {
            initiator: DEMO_LOGINS.otherInitiator,
            recipientCode: 'RCP-001',
            amountKopecks: 1_000_00,
            status,
            createdAt: '2026-11-05T10:00:00Z',
            updatedAt: '2026-11-30T10:00:00Z',
          }),
        );
      }

      for (let i = 0; i < 60; i++) {
        const at = new Date(Date.UTC(2026, 9, 1, 0, i)).toISOString();
        await insertTask(db, {
          initiator: PAGING_INITIATOR,
          recipientCode: 'RCP-010',
          amountKopecks: 100 + i,
          status: 'sending',
          createdAt: at,
          updatedAt: at,
        });
      }
    } finally {
      await db.destroy();
    }

    initiator = await signIn(api.app, DEMO_LOGINS.initiator);
    otherInitiator = await signIn(api.app, DEMO_LOGINS.otherInitiator);
    pagingInitiator = await signIn(api.app, PAGING_INITIATOR);
    operator = await signIn(api.app, DEMO_LOGINS.operator);
  });

  afterAll(async () => {
    await api.close();
  });

  function list(query: string, cookie = initiator) {
    return http(api.app).get(`/api/initiator/tasks${query}`).set('Cookie', cookie);
  }

  /** Номера заданий страницы по порядку. */
  async function numbers(query: string, cookie = initiator): Promise<number[]> {
    const response = await list(query, cookie);
    expect(response.status).toBe(200);
    return initiatorTaskListSchema.parse(response.body).items.map((item) => item.number);
  }

  describe('список', () => {
    it('отдаёт только свои задания: сначала недавно изменённые, общее число, страница по 25', async () => {
      const response = await list('');

      expect(response.status).toBe(200);
      const page = initiatorTaskListSchema.parse(response.body);
      expect(page.items.map((item) => item.number)).toEqual([
        mine.G,
        mine.F,
        mine.E,
        mine.D,
        mine.B,
        mine.C,
        mine.A,
      ]);
      expect(page).toMatchObject({ total: 7, page: 1, size: 25 });
      expect(page.items.find((item) => item.number === mine.D)).toEqual({
        number: mine.D,
        createdAt: '2026-11-10T10:00:00.000Z',
        updatedAt: '2026-11-12T10:00:00.000Z',
        recipient: {
          id: expect.any(Number) as unknown,
          code: 'RCP-001',
          name: 'ООО «Северный ветер»',
        },
        amountKopecks: 5_00,
        status: 'rejected',
        statusLabel: 'Отклонено',
        actionRequired: true,
      });
      for (const item of page.items) {
        expect(item.statusLabel).toBe(TASK_STATUS_LABELS[item.status]);
      }
    });

    it('«Требует моего действия» — только «Отклонено» без замены', async () => {
      const page = initiatorTaskListSchema.parse((await list('')).body);

      const flagged = page.items.filter((item) => item.actionRequired).map((item) => item.number);

      expect(flagged).toEqual([mine.D]);
    });

    it('чужие задания не попадают ни в список, ни в поиск по номеру', async () => {
      const own = await numbers('');
      const theirs = await numbers('', otherInitiator);

      expect(theirs.sort()).toEqual([...others].sort());
      expect(own.filter((number) => others.includes(number))).toEqual([]);
      expect(await numbers(`?q=${others[0]}`)).toEqual([]);
    });
  });

  describe('сортировка', () => {
    it.each([
      ['number', ['A', 'B', 'C', 'D', 'E', 'F', 'G']],
      ['-number', ['G', 'F', 'E', 'D', 'C', 'B', 'A']],
      ['updatedAt', ['A', 'C', 'B', 'D', 'E', 'F', 'G']],
      // Равные суммы — сначала недавно изменённое.
      ['amount', ['D', 'B', 'F', 'E', 'A', 'G', 'C']],
      ['-amount', ['C', 'G', 'A', 'F', 'E', 'B', 'D']],
      // Порядок статусов — порядок enum: передаётся, принято, выполнено, отклонено, закрыто.
      ['status', ['F', 'A', 'B', 'C', 'E', 'D', 'G']],
      ['-status', ['G', 'E', 'D', 'C', 'B', 'F', 'A']],
    ] as const)('sort=%s', async (sort, order) => {
      expect(await numbers(`?sort=${sort}`)).toEqual(order.map((key) => mine[key]));
    });
  });

  describe('фильтры и поиск', () => {
    it('по статусам: через запятую или повтором параметра', async () => {
      expect(await numbers('?status=rejected,done')).toEqual([mine.E, mine.D, mine.C]);
      expect(await numbers('?status=sending&status=closed')).toEqual([mine.G, mine.F, mine.A]);
    });

    it('по периоду создания: начало включительно, конец не включая', async () => {
      const from = encodeURIComponent('2026-11-03T10:00:00Z');
      const to = encodeURIComponent('2026-11-16T10:00:00Z');

      expect(await numbers(`?from=${from}&to=${to}`)).toEqual([mine.E, mine.D, mine.C]);
      expect(await numbers(`?from=${encodeURIComponent('2026-11-15T13:00:00+03:00')}`)).toEqual([
        mine.G,
        mine.F,
        mine.E,
      ]);
      expect(await numbers(`?to=${encodeURIComponent('2026-11-03T10:00:00Z')}`)).toEqual([
        mine.B,
        mine.A,
      ]);
    });

    it('поиск по названию получателя без учёта регистра', async () => {
      expect(await numbers(`?q=${encodeURIComponent('северн')}`)).toEqual([mine.G, mine.D, mine.A]);
      expect(await numbers(`?q=${encodeURIComponent('  ПОЛЯРНАЯ ')}`)).toEqual([mine.F, mine.E]);
    });

    it('поиск по номеру: «1024» и «№ 1024»', async () => {
      expect(await numbers(`?q=${mine.D}`)).toEqual([mine.D]);
      expect(await numbers(`?q=${encodeURIComponent(`№ ${mine.D}`)}`)).toEqual([mine.D]);
      expect(await numbers(`?q=${encodeURIComponent('№99999999999')}`)).toEqual([]);
    });

    it('символы шаблона в поиске ищутся как есть', async () => {
      expect(await numbers(`?q=${encodeURIComponent('%')}`)).toEqual([]);
      expect(await numbers(`?q=${encodeURIComponent('_')}`)).toEqual([]);
    });

    it('«Требуют моего действия» и сочетание фильтров', async () => {
      expect(await numbers('?needsAction=true')).toEqual([mine.D]);
      expect(await numbers('?needsAction=false')).toHaveLength(7);
      expect(
        await numbers(`?status=rejected&q=${encodeURIComponent('Полярн')}&sort=number`),
      ).toEqual([mine.E]);
    });

    it('общее число считает все строки по фильтрам, а не только страницу', async () => {
      const page = initiatorTaskListSchema.parse((await list('?status=rejected,sending')).body);

      expect(page.total).toBe(4);
    });
  });

  describe('страницы', () => {
    it.each([25, 50, 100] as const)('size=%i', async (size) => {
      const page = initiatorTaskListSchema.parse(
        (await list(`?size=${size}`, pagingInitiator)).body,
      );

      expect(page.items).toHaveLength(Math.min(size, 60));
      expect(page).toMatchObject({ total: 60, page: 1, size });
    });

    it('страницы по 25 идут подряд без пропусков и повторов; за последней — пусто', async () => {
      const pages = await Promise.all(
        [1, 2, 3].map((page) => numbers(`?sort=number&page=${page}`, pagingInitiator)),
      );
      const all = await numbers('?sort=number&size=100', pagingInitiator);

      expect(pages.map((page) => page.length)).toEqual([25, 25, 10]);
      expect(pages.flat()).toEqual(all);
      const beyond = initiatorTaskListSchema.parse((await list('?page=4', pagingInitiator)).body);
      expect(beyond).toMatchObject({ items: [], total: 60, page: 4 });
    });
  });

  describe('проверка параметров', () => {
    it.each([
      ['size=20', 'size'],
      ['page=0', 'page'],
      ['page=abc', 'page'],
      ['sort=recipient', 'sort'],
      ['status=unknown', 'status'],
      ['from=yesterday', 'from'],
      ['needsAction=maybe', 'needsAction'],
      [
        `from=${encodeURIComponent('2026-11-10T00:00:00Z')}&to=${encodeURIComponent('2026-11-10T00:00:00Z')}`,
        'to',
      ],
    ])('%s — 400 validation_error', async (query, field) => {
      const response = await list(`?${query}`);

      expect(response.status).toBe(400);
      const error = apiErrorSchema.parse(response.body);
      expect(error.code).toBe('validation_error');
      expect(error.details).toMatchObject({ issues: [{ path: [field] }] });
    });
  });

  describe('счётчик «Требуют моего действия»', () => {
    function counters(cookie: string) {
      return http(api.app).get('/api/initiator/counters').set('Cookie', cookie);
    }

    it('считает свои «Отклонено» без замены', async () => {
      for (const [cookie, needsAction] of [
        [initiator, 1],
        [otherInitiator, 2],
        [pagingInitiator, 0],
      ] as const) {
        const response = await counters(cookie);
        expect(response.status).toBe(200);
        expect(initiatorCountersSchema.parse(response.body)).toEqual({ needsAction });
      }
    });

    it('совпадает с числом строк фильтра «Требуют моего действия»', async () => {
      const counted = initiatorCountersSchema.parse((await counters(otherInitiator)).body);
      const listed = initiatorTaskListSchema.parse(
        (await list('?needsAction=true', otherInitiator)).body,
      );

      expect(listed.total).toBe(counted.needsAction);
    });
  });

  describe('доступ', () => {
    it('оператор — 403, без сессии — 401', async () => {
      for (const path of ['/api/initiator/tasks', '/api/initiator/counters']) {
        expect((await http(api.app).get(path).set('Cookie', operator)).status).toBe(403);
        expect((await http(api.app).get(path)).status).toBe(401);
      }
    });
  });
});
