import {
  apiErrorSchema,
  initiatorListSchema,
  operatorTaskListSchema,
  TECH_STATE_LABELS,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/database.js';
import {
  TECH_STATE_LABELS as RULES_TECH_STATE_LABELS,
  type TechState,
} from '../src/rules/index.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { insertTask, type TaskSeed } from './support/task-seeds.js';
import { startTestApi, type TestApi } from './support/test-api.js';

type Letter = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I';

/**
 * Набор «Всех заданий»: девять заданий трёх инициаторов во всех семи технических состояниях.
 * RCP-001 «Северный ветер», RCP-002 «Речные линии», RCP-003 «Тёплый дом»,
 * RCP-009 «Полярная звезда», RCP-010 «Уральские мастерские», RCP-026 «Северное сияние».
 */
const SEEDS: Record<
  Letter,
  Omit<TaskSeed, 'createdAt' | 'updatedAt'> & { created: string; updated: string }
> = {
  A: {
    initiator: 'sokolova',
    recipientCode: 'RCP-001',
    amountKopecks: 1_000_00,
    state: 'awaiting_attempt',
    created: '01',
    updated: '01',
  },
  B: {
    initiator: 'sokolova',
    recipientCode: 'RCP-002',
    amountKopecks: 250_50,
    state: 'awaiting_result',
    created: '02',
    updated: '05',
  },
  C: {
    initiator: 'sokolova',
    recipientCode: 'RCP-003',
    amountKopecks: 99_999_99,
    state: 'result_received',
    created: '03',
    updated: '04',
  },
  D: {
    initiator: 'sokolova',
    recipientCode: 'RCP-009',
    amountKopecks: 5_00,
    state: 'stopped_format_error',
    created: '10',
    updated: '12',
  },
  E: {
    initiator: 'lebedev',
    recipientCode: 'RCP-001',
    amountKopecks: 700_00,
    state: 'rejection_received',
    created: '15',
    updated: '16',
  },
  F: {
    initiator: 'lebedev',
    recipientCode: 'RCP-026',
    amountKopecks: 12_345_00,
    state: 'closed_without_receipt',
    created: '20',
    updated: '21',
  },
  G: {
    initiator: 'lebedev',
    recipientCode: 'RCP-002',
    amountKopecks: 3_000_00,
    state: 'closed_with_receipt',
    created: '22',
    updated: '23',
  },
  // H закрывали, а потом возобновили: сейчас ждёт попытки, но «закрыто оператором».
  H: {
    initiator: 'lebedev',
    recipientCode: 'RCP-003',
    amountKopecks: 42_00,
    state: 'awaiting_attempt',
    created: '25',
    updated: '26',
    rules: { everClosed: true },
  },
  I: {
    initiator: 'kovaleva',
    recipientCode: 'RCP-010',
    amountKopecks: 800_00,
    state: 'result_received',
    created: '28',
    updated: '29',
  },
};

const LETTERS = Object.keys(SEEDS) as Letter[];

describe('«Все задания» оператора', () => {
  let api: TestApi;
  let operator: string;
  let initiator: string;
  const task = {} as Record<Letter, number>;
  const operationKey = {} as Record<Letter, string>;
  const initiatorId: Record<string, number> = {};

  beforeAll(async () => {
    api = await startTestApi();
    const db = createDatabase(api.databaseUrl);
    try {
      for (const letter of LETTERS) {
        const { created, updated, ...seed } = SEEDS[letter];
        task[letter] = await insertTask(db, {
          ...seed,
          createdAt: `2026-11-${created}T10:00:00Z`,
          updatedAt: `2026-11-${updated}T10:00:00Z`,
        });
        const row = await db
          .selectFrom('tasks')
          .select(['operation_key', 'initiator_id'])
          .where('number', '=', task[letter])
          .executeTakeFirstOrThrow();
        operationKey[letter] = row.operation_key;
        initiatorId[seed.initiator] = row.initiator_id;
      }
    } finally {
      await db.destroy();
    }
    operator = await signIn(api.app, DEMO_LOGINS.operator);
    initiator = await signIn(api.app, DEMO_LOGINS.initiator);
  });

  afterAll(async () => {
    await api.close();
  });

  function list(query: string, cookie = operator) {
    return http(api.app).get(`/api/operator/tasks${query}`).set('Cookie', cookie);
  }

  /** Буквы заданий страницы по порядку. */
  async function letters(query: string): Promise<Letter[]> {
    const response = await list(query);
    expect(response.status).toBe(200);
    const byNumber = new Map(LETTERS.map((letter) => [task[letter], letter]));
    return operatorTaskListSchema
      .parse(response.body)
      .items.map((item) => byNumber.get(item.number) ?? ('?' as Letter));
  }

  /** То же, но без порядка: для фильтров. */
  async function found(query: string): Promise<Letter[]> {
    return (await letters(query)).sort();
  }

  describe('список', () => {
    it('показывает задания всех инициаторов, недавно изменённые первыми', async () => {
      expect(await letters('')).toEqual(['I', 'H', 'G', 'F', 'E', 'D', 'B', 'C', 'A']);
    });

    it('строка: номер, ключ операции, инициатор, получатель, сумма, статус и техническое состояние с моментом начала', async () => {
      const response = await list(`?number=${task.G}`);

      expect(operatorTaskListSchema.parse(response.body)).toEqual({
        items: [
          {
            number: task.G,
            operationKey: operationKey.G,
            createdAt: '2026-11-22T10:00:00.000Z',
            updatedAt: '2026-11-23T10:00:00.000Z',
            initiator: { id: initiatorId.lebedev, name: 'Игорь Лебедев' },
            recipient: {
              id: expect.any(Number) as unknown,
              code: 'RCP-002',
              name: 'АО «Речные линии»',
            },
            amountKopecks: 3_000_00,
            status: 'closed',
            statusLabel: 'Закрыто без подтверждения',
            techState: 'closed_with_receipt',
            techStateLabel: 'Снято с контроля, есть квитанция',
            techStateSince: '2026-11-23T10:00:00.000Z',
            closedByOperator: true,
          },
        ],
        total: 1,
        page: 1,
        size: 25,
      });
    });

    it('названия технических состояний в контрактах совпадают с ядром правил', () => {
      expect(TECH_STATE_LABELS).toEqual(RULES_TECH_STATE_LABELS);
    });
  });

  describe('каждый фильтр', () => {
    it('номер задания', async () => {
      expect(await found(`?number=${task.E}`)).toEqual(['E']);
      expect(await found('?number=999999')).toEqual([]);
    });

    it('ключ операции целиком, в любом регистре и с пробелами по краям', async () => {
      expect(await found(`?operationKey=${operationKey.D}`)).toEqual(['D']);
      expect(
        await found(`?operationKey=${encodeURIComponent(` ${operationKey.F.toUpperCase()} `)}`),
      ).toEqual(['F']);
      expect(await found('?operationKey=00000000-0000-4000-8000-000000000000')).toEqual([]);
    });

    it('инициатор', async () => {
      expect(await found(`?initiatorId=${initiatorId.sokolova}`)).toEqual(['A', 'B', 'C', 'D']);
      expect(await found(`?initiatorId=${initiatorId.kovaleva}`)).toEqual(['I']);
    });

    it('получатель: часть названия без учёта регистра или код', async () => {
      expect(await found(`?recipient=${encodeURIComponent('северн')}`)).toEqual(['A', 'E', 'F']);
      expect(await found('?recipient=RCP-002')).toEqual(['B', 'G']);
      expect(await found(`?recipient=${encodeURIComponent('100%')}`)).toEqual([]);
    });

    it('статус: один или несколько', async () => {
      expect(await found('?status=sending')).toEqual(['A', 'D', 'H']);
      expect(await found('?status=done,rejected')).toEqual(['C', 'E', 'I']);
      expect(await found('?status=closed&status=accepted')).toEqual(['B', 'F', 'G']);
    });

    it.each<[TechState[], Letter[]]>([
      [['awaiting_attempt'], ['A', 'H']],
      [['stopped_format_error'], ['D']],
      [['awaiting_result'], ['B']],
      [['result_received'], ['C', 'I']],
      [['rejection_received'], ['E']],
      [['closed_without_receipt'], ['F']],
      [['closed_with_receipt'], ['G']],
      [
        ['stopped_format_error', 'closed_with_receipt'],
        ['D', 'G'],
      ],
    ])('техническое состояние %j', async (states, expected) => {
      expect(await found(`?techState=${states.join(',')}`)).toEqual(expected);
    });

    it('период создания: начало включительно, конец не включая', async () => {
      const from = '2026-11-10T10:00:00Z';
      const to = '2026-11-22T10:00:00Z';
      expect(await found(`?from=${from}&to=${to}`)).toEqual(['D', 'E', 'F']);
      expect(await found(`?from=2026-11-25T00:00:00Z`)).toEqual(['H', 'I']);
      expect(await found(`?to=2026-11-03T00:00:00Z`)).toEqual(['A', 'B']);
    });

    it('«закрыто оператором» — и закрытые сейчас, и возобновлённые', async () => {
      expect(await found('?closedByOperator=true')).toEqual(['F', 'G', 'H']);
      expect(await found('?closedByOperator=false')).toEqual(LETTERS);
    });

    it('фильтры складываются', async () => {
      const query = `?initiatorId=${initiatorId.lebedev}&status=sending,closed&closedByOperator=true&recipient=RCP-0`;
      expect(await found(query)).toEqual(['F', 'G', 'H']);
      expect(await found(`${query}&techState=closed_without_receipt`)).toEqual(['F']);
    });

    it.each([
      ['?number=abc', 'number'],
      ['?number=0', 'number'],
      ['?operationKey=1234', 'operationKey'],
      ['?initiatorId=x', 'initiatorId'],
      ['?techState=lost', 'techState'],
      ['?status=lost', 'status'],
      ['?closedByOperator=maybe', 'closedByOperator'],
      ['?from=2026-11-10T00:00:00Z&to=2026-11-01T00:00:00Z', 'to'],
    ])('неверный параметр %s — 400 validation_error', async (query, field) => {
      const response = await list(query);

      expect(response.status).toBe(400);
      const error = apiErrorSchema.parse(response.body);
      expect(error.code).toBe('validation_error');
      expect(JSON.stringify(error.details)).toContain(`"${field}"`);
    });
  });

  describe('страницы и сортировка на сервере', () => {
    it('сумма по возрастанию и по убыванию', async () => {
      expect(await letters('?sort=amount')).toEqual(['D', 'H', 'B', 'E', 'I', 'A', 'G', 'F', 'C']);
      expect(await letters('?sort=-amount')).toEqual(['C', 'F', 'G', 'A', 'I', 'E', 'B', 'H', 'D']);
    });

    it('статус в порядке статусов, внутри — недавно изменённые первыми', async () => {
      expect(await letters('?sort=status')).toEqual(['H', 'D', 'A', 'B', 'I', 'C', 'E', 'G', 'F']);
    });

    it('номер; страницы отдают общее число и не теряют строк', async () => {
      const first = operatorTaskListSchema.parse((await list('?sort=number&size=25&page=1')).body);
      expect(first.items.map((item) => item.number)).toEqual(LETTERS.map((l) => task[l]));
      expect(first.total).toBe(9);

      const beyond = operatorTaskListSchema.parse((await list('?page=2')).body);
      expect(beyond).toMatchObject({ items: [], total: 9, page: 2, size: 25 });
    });
  });

  describe('инициаторы для фильтра', () => {
    it('все инициаторы по имени, без операторов', async () => {
      const response = await http(api.app).get('/api/operator/initiators').set('Cookie', operator);

      expect(response.status).toBe(200);
      expect(initiatorListSchema.parse(response.body).items).toEqual([
        { id: initiatorId.sokolova, name: 'Анна Соколова' },
        { id: initiatorId.lebedev, name: 'Игорь Лебедев' },
        { id: initiatorId.kovaleva, name: 'Марина Ковалёва' },
      ]);
    });
  });

  describe('доступ', () => {
    it.each(['/api/operator/tasks', `/api/operator/tasks/1`, '/api/operator/initiators'])(
      'инициатор на %s — 403 forbidden',
      async (path) => {
        const response = await http(api.app).get(path).set('Cookie', initiator);

        expect(response.status).toBe(403);
        expect(apiErrorSchema.parse(response.body).code).toBe('forbidden');
      },
    );

    it.each(['/api/operator/tasks', `/api/operator/tasks/1`, '/api/operator/initiators'])(
      'без сессии %s — 401 unauthorized',
      async (path) => {
        const response = await http(api.app).get(path);

        expect(response.status).toBe(401);
      },
    );
  });
});
