import { randomUUID } from 'node:crypto';
import {
  alreadyReplacedDetailsSchema,
  apiErrorSchema,
  type CreateTaskRequest,
  initiatorCountersSchema,
  initiatorTaskCardSchema,
  initiatorTaskListSchema,
  operatorTaskCardSchema,
  recipientListSchema,
  similarTaskDetailsSchema,
  submissionKeyReusedDetailsSchema,
} from '@obmen/contracts';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/database.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { insertTask } from './support/task-seeds.js';
import { startTestApi, type TestApi } from './support/test-api.js';

describe('Создание задания и карточка инициатора', () => {
  let api: TestApi;
  let initiator: string;
  let otherInitiator: string;
  let operator: string;
  let recipients: number[];
  let recipientCodes: Map<number, string>;
  let nextRecipient = 0;

  beforeAll(async () => {
    api = await startTestApi();
    initiator = await signIn(api.app, DEMO_LOGINS.initiator);
    otherInitiator = await signIn(api.app, DEMO_LOGINS.otherInitiator);
    operator = await signIn(api.app, DEMO_LOGINS.operator);
    const list = await http(api.app).get('/api/recipients').set('Cookie', initiator);
    const items = recipientListSchema.parse(list.body).items;
    recipients = items.map((item) => item.id);
    recipientCodes = new Map(items.map((item) => [item.id, item.code]));
  });

  afterAll(async () => {
    await api.close();
  });

  /**
   * Заполненная форма: у каждой проверки свой получатель, чтобы похожие задания не пересекались.
   * После круга по справочнику получатели повторяются с другой суммой.
   */
  function form(overrides: Partial<CreateTaskRequest> = {}): CreateTaskRequest {
    const n = nextRecipient++;
    return {
      submissionKey: randomUUID(),
      recipientId: recipients[n % recipients.length] ?? 0,
      amountKopecks: 1_250_00 + Math.floor(n / recipients.length),
      purpose: 'Оплата по договору № 17 за декабрь',
      ...overrides,
    };
  }

  function create(body: unknown, cookie = initiator) {
    return http(api.app)
      .post('/api/initiator/tasks')
      .set('Cookie', cookie)
      .send(body as object);
  }

  function card(number: number, cookie = initiator) {
    return http(api.app).get(`/api/initiator/tasks/${number}`).set('Cookie', cookie);
  }

  describe('создание', () => {
    it('создаёт задание «Передаётся» и отдаёт карточку: действие не требуется, в хронологии — создание', async () => {
      const body = form({ purpose: '  Оплата по договору № 17  ' });

      const response = await create(body);

      expect(response.status).toBe(201);
      const created = initiatorTaskCardSchema.parse(response.body);
      expect(created).toMatchObject({
        recipient: { id: body.recipientId },
        amountKopecks: 1_250_00,
        purpose: 'Оплата по договору № 17',
        status: 'sending',
        statusLabel: 'Передаётся',
        actionRequired: false,
        actionLine: 'Ваше действие: не требуется',
        text: ['Передаём задание исполнителю.'],
        statusHint: null,
        warning: null,
        facts: [],
        result: null,
        rejection: null,
        closure: null,
        replacesNumber: null,
        replacedByNumber: null,
        timeline: [{ at: created.createdAt, kind: 'task_created', text: ['Задание создано'] }],
      });
      expect(created).not.toHaveProperty('operationKey');

      const read = await card(created.number);
      expect(read.status).toBe(200);
      expect(read.body).toEqual(response.body);
    });

    it('ключ операции — UUID v7; срок первого действия — «сейчас», в той же записи', async () => {
      const created = initiatorTaskCardSchema.parse((await create(form())).body);

      // Ключ операции и расписание инициатору не показываются: смотрим в строку задания.
      const db = createDatabase(api.databaseUrl);
      try {
        const row = await db
          .selectFrom('tasks')
          .select(['operation_key', 'next_action_at', 'created_at', 'tech_state'])
          .where('number', '=', created.number)
          .executeTakeFirstOrThrow();
        expect(row.operation_key).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
        expect(row.next_action_at).toEqual(row.created_at);
        expect(row.tech_state).toBe('awaiting_attempt');
      } finally {
        await db.destroy();
      }
    });
  });

  describe('повторная отправка формы', () => {
    it('тот же ключ с тем же содержанием — 200 с уже созданным заданием', async () => {
      const body = form();
      const first = await create(body);

      const again = await create(body);

      expect(first.status).toBe(201);
      expect(again.status).toBe(200);
      expect(again.body).toEqual(first.body);
    });

    it('две одновременные отправки с одним ключом создают одно задание', async () => {
      const body = form();

      const responses = await Promise.all([create(body), create(body), create(body)]);

      expect(responses.map((r) => r.status).sort()).toEqual([200, 200, 201]);
      const numbers = responses.map((r) => initiatorTaskCardSchema.parse(r.body).number);
      expect(new Set(numbers).size).toBe(1);
    });

    it('тот же ключ с другим содержанием — 409 submission_key_reused со ссылкой на созданное', async () => {
      const body = form();
      const first = initiatorTaskCardSchema.parse((await create(body)).body);

      const changed = await create({ ...body, amountKopecks: body.amountKopecks + 1 });

      expect(changed.status).toBe(409);
      const error = apiErrorSchema.parse(changed.body);
      expect(error.code).toBe('submission_key_reused');
      expect(submissionKeyReusedDetailsSchema.parse(error.details).task.number).toBe(first.number);
    });

    it('одинаковое содержание с разными ключами и отметкой «Это отдельное задание» — два задания', async () => {
      const body = form();
      const first = initiatorTaskCardSchema.parse((await create(body)).body);

      const second = await create({ ...body, submissionKey: randomUUID(), separateTask: true });

      expect(second.status).toBe(201);
      expect(initiatorTaskCardSchema.parse(second.body).number).not.toBe(first.number);
    });
  });

  describe('похожее задание', () => {
    it('тот же получатель и сумма за 10 минут без отметки — 409 similar_task_exists со ссылкой', async () => {
      const body = form();
      const first = initiatorTaskCardSchema.parse((await create(body)).body);

      const similar = await create({ ...body, submissionKey: randomUUID(), purpose: 'Другое' });

      expect(similar.status).toBe(409);
      const error = apiErrorSchema.parse(similar.body);
      expect(error.code).toBe('similar_task_exists');
      expect(error.message).toContain(`№ ${first.number}`);
      expect(similarTaskDetailsSchema.parse(error.details).similarTask).toEqual({
        number: first.number,
        createdAt: first.createdAt,
      });
    });

    it('одновременные отправки одинакового содержания с разными ключами без отметки — одно задание, остальным 409', async () => {
      const body = form();

      const responses = await Promise.all([
        create(body),
        create({ ...body, submissionKey: randomUUID() }),
        create({ ...body, submissionKey: randomUUID() }),
      ]);

      expect(responses.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      const created = initiatorTaskCardSchema.parse(responses.find((r) => r.status === 201)?.body);
      for (const response of responses.filter((r) => r.status === 409)) {
        const error = apiErrorSchema.parse(response.body);
        expect(error.code).toBe('similar_task_exists');
        expect(similarTaskDetailsSchema.parse(error.details).similarTask.number).toBe(
          created.number,
        );
      }
    });

    it('другая сумма, другой инициатор или задание старше 10 минут — не похожие', async () => {
      const body = form();
      const first = initiatorTaskCardSchema.parse((await create(body)).body);
      const otherAmount = await create({
        ...body,
        submissionKey: randomUUID(),
        amountKopecks: body.amountKopecks + 100,
      });
      const otherInitiatorTask = await create(
        { ...body, submissionKey: randomUUID() },
        otherInitiator,
      );

      // Состарить задание можно только в БД: часов приложения проверка не подменяет.
      const db = createDatabase(api.databaseUrl);
      try {
        await db
          .updateTable('tasks')
          .set({ created_at: new Date(Date.now() - 10 * 60_000 - 1_000) })
          .where('number', '=', first.number)
          .execute();
      } finally {
        await db.destroy();
      }
      const afterWindow = await create({ ...body, submissionKey: randomUUID() });

      expect(otherAmount.status).toBe(201);
      expect(otherInitiatorTask.status).toBe(201);
      expect(afterWindow.status).toBe(201);
    });
  });

  describe('проверка запроса', () => {
    it.each([
      ['сумма ноль', { amountKopecks: 0 }, 'amountKopecks'],
      ['отрицательная сумма', { amountKopecks: -100 }, 'amountKopecks'],
      ['дробные копейки', { amountKopecks: 10.5 }, 'amountKopecks'],
      ['сумма строкой', { amountKopecks: '100' }, 'amountKopecks'],
      ['пустое назначение', { purpose: '   ' }, 'purpose'],
      ['назначение длиннее 210 символов', { purpose: 'я'.repeat(211) }, 'purpose'],
      ['ключ отправки не UUID', { submissionKey: 'abc' }, 'submissionKey'],
      ['получатель не указан', { recipientId: undefined }, 'recipientId'],
      ['получателя нет в справочнике', { recipientId: 999_999 }, 'recipientId'],
    ])('%s — 400 validation_error', async (_, overrides, field) => {
      const response = await create({ ...form(), ...overrides });

      expect(response.status).toBe(400);
      const error = apiErrorSchema.parse(response.body);
      expect(error.code).toBe('validation_error');
      expect(error.details).toMatchObject({ issues: [{ path: [field] }] });
    });

    it('назначение ровно 210 символов после обрезки пробелов проходит', async () => {
      const response = await create(form({ purpose: `  ${'я'.repeat(210)}  ` }));

      expect(response.status).toBe(201);
      expect(initiatorTaskCardSchema.parse(response.body).purpose).toHaveLength(210);
    });
  });

  describe('карточка «Закрыто без подтверждения» (ADR-0008)', () => {
    it('называет оператора, который закрыл задание: в данных закрытия и рядом с предупреждением; время и причина — фактами, оговорка о результате — в подсказке', async () => {
      const db = createDatabase(api.databaseUrl);
      const number = await insertTask(db, {
        initiator: DEMO_LOGINS.initiator,
        recipientCode: 'RCP-005',
        amountKopecks: 300_00,
        state: 'closed_with_receipt',
        createdAt: '2026-12-01T09:00:00Z',
        updatedAt: '2026-12-01T10:00:00Z',
        closedBy: DEMO_LOGINS.otherOperator,
      }).finally(() => db.destroy());

      const response = await card(number);

      expect(response.status).toBe(200);
      expect(initiatorTaskCardSchema.parse(response.body)).toMatchObject({
        status: 'closed',
        statusLabel: 'Закрыто без подтверждения',
        actionRequired: false,
        actionLine: 'Ваше действие: не требуется',
        text: [],
        statusHint:
          'Исполнитель не подтвердил исполнение. Если результат придёт позже, статус сменится на «Выполнено».',
        warning: {
          text: 'Не создавайте такое же задание повторно, не уточнив у оператора: исходное могло быть исполнено.',
          facts: [{ term: 'Кто закрыл', text: 'Татьяна Белова' }],
        },
        facts: [
          { term: 'Время закрытия', dateTime: '2026-12-01T10:00:00.000Z' },
          { term: 'Причина закрытия', text: 'Подтверждено по телефону' },
          { term: 'Исполнитель', text: 'принял задание, результата нет' },
        ],
        closure: {
          closedAt: '2026-12-01T10:00:00.000Z',
          reason: 'Подтверждено по телефону',
          closedBy: 'Татьяна Белова',
        },
      });
    });
  });

  describe('исправленное задание (ADR-0011)', () => {
    /** Своё задание «Отклонено» с содержанием формы: так его видит инициатор после отказа. */
    async function rejectedTask(
      body: CreateTaskRequest,
      initiatorLogin: string = DEMO_LOGINS.initiator,
    ) {
      const now = new Date().toISOString();
      const db = createDatabase(api.databaseUrl);
      try {
        return await insertTask(db, {
          initiator: initiatorLogin,
          recipientCode: recipientCodes.get(body.recipientId) ?? '',
          amountKopecks: body.amountKopecks,
          state: 'rejected',
          createdAt: now,
          updatedAt: now,
        });
      } finally {
        await db.destroy();
      }
    }

    function operatorCard(number: number) {
      return http(api.app)
        .get(`/api/operator/tasks/${number}`)
        .set('Cookie', operator)
        .then((response) => operatorTaskCardSchema.parse(response.body));
    }

    async function needsAction() {
      const response = await http(api.app).get('/api/initiator/counters').set('Cookie', initiator);
      return initiatorCountersSchema.parse(response.body).needsAction;
    }

    it('создаётся вместо своего отклонённого с новым ключом операции; ссылки «Заменяет» и «Заменено» — в карточках инициатора и оператора, заменённое больше не требует действия', async () => {
      const body = form({ amountKopecks: 2_000_000_00 });
      const replaced = await rejectedTask(body);
      const needsActionBefore = await needsAction();

      const response = await create({
        ...body,
        amountKopecks: 900_000_00,
        replacesNumber: replaced,
      });

      expect(response.status).toBe(201);
      const corrected = initiatorTaskCardSchema.parse(response.body);
      expect(corrected).toMatchObject({
        status: 'sending',
        amountKopecks: 900_000_00,
        replacesNumber: replaced,
        replacedByNumber: null,
      });

      const original = initiatorTaskCardSchema.parse((await card(replaced)).body);
      expect(original).toMatchObject({
        status: 'rejected',
        actionRequired: false,
        actionLine: 'Ваше действие: не требуется',
        text: [
          `Исполнитель отказал: «Сумма больше лимита». Заменено исправленным заданием № ${corrected.number}.`,
        ],
        rejection: { code: 'amount_over_limit', text: 'Сумма больше лимита' },
        replacesNumber: null,
        replacedByNumber: corrected.number,
      });
      expect(original.timeline.at(-1)).toMatchObject({
        kind: 'replaced',
        text: [`Заменено исправленным заданием № ${corrected.number}`],
      });

      const [originalForOperator, correctedForOperator] = [
        await operatorCard(replaced),
        await operatorCard(corrected.number),
      ];
      expect(originalForOperator).toMatchObject({
        replacesNumber: null,
        replacedByNumber: corrected.number,
      });
      expect(correctedForOperator).toMatchObject({
        replacesNumber: replaced,
        replacedByNumber: null,
      });
      expect(correctedForOperator.operationKey).not.toBe(originalForOperator.operationKey);
      // Повторно отправить отклонённое оператор не может и после замены (ADR-0011).
      expect(
        originalForOperator.actions.find((action) => action.action === 'retry_now'),
      ).toMatchObject({
        action: 'retry_now',
        available: false,
        reason:
          'Отклонённое задание повторно не отправляется: исправить его может только инициатор, создав исправленное задание.',
      });

      expect(await needsAction()).toBe(needsActionBefore - 1);
      const list = await http(api.app)
        .get('/api/initiator/tasks?needsAction=true&size=100')
        .set('Cookie', initiator);
      const numbers = initiatorTaskListSchema.parse(list.body).items.map((item) => item.number);
      expect(numbers).not.toContain(replaced);
    });

    it('заменяемое задание не считается похожим, другое похожее — считается', async () => {
      const body = form();
      const replaced = await rejectedTask(body);

      const sameContent = await create({ ...body, replacesNumber: replaced });

      expect(sameContent.status).toBe(201);

      const other = form();
      const similar = initiatorTaskCardSchema.parse((await create(other)).body);
      const otherReplaced = await rejectedTask(other);

      const response = await create({
        ...other,
        submissionKey: randomUUID(),
        replacesNumber: otherReplaced,
      });

      expect(response.status).toBe(409);
      const error = apiErrorSchema.parse(response.body);
      expect(similarTaskDetailsSchema.parse(error.details).similarTask.number).toBe(similar.number);
    });

    it('вторая замена того же задания — 422 со ссылкой на исправленное; повтор той же формы — 200 с тем же заданием', async () => {
      const body = form();
      const replaced = await rejectedTask(body);
      const first = await create({ ...body, replacesNumber: replaced });
      const corrected = initiatorTaskCardSchema.parse(first.body);

      const again = await create({ ...body, replacesNumber: replaced });
      const second = await create({
        ...body,
        submissionKey: randomUUID(),
        amountKopecks: body.amountKopecks + 1,
        replacesNumber: replaced,
      });

      expect(again.status).toBe(200);
      expect(initiatorTaskCardSchema.parse(again.body).number).toBe(corrected.number);
      expect(second.status).toBe(422);
      const error = apiErrorSchema.parse(second.body);
      expect(error).toMatchObject({
        code: 'action_unavailable',
        message: `Задание № ${replaced} уже заменено исправленным заданием № ${corrected.number}.`,
      });
      expect(alreadyReplacedDetailsSchema.parse(error.details).replacedBy).toEqual({
        number: corrected.number,
        createdAt: corrected.createdAt,
      });
      expect(initiatorTaskCardSchema.parse((await card(replaced)).body).replacedByNumber).toBe(
        corrected.number,
      );
    });

    it('тот же ключ формы с другим заменяемым заданием — 409 submission_key_reused', async () => {
      const body = form();
      const replaced = await rejectedTask(body);
      await create({ ...body, separateTask: true });

      const response = await create({ ...body, separateTask: true, replacesNumber: replaced });

      expect(response.status).toBe(409);
      expect(apiErrorSchema.parse(response.body).code).toBe('submission_key_reused');
    });

    it('чужое и несуществующее задание — 404; не отклонённое — 422 со статусом', async () => {
      const body = form();
      const foreign = await rejectedTask(body, DEMO_LOGINS.otherInitiator);
      const sending = initiatorTaskCardSchema.parse((await create(form())).body);

      const responses = {
        foreign: await create({ ...body, replacesNumber: foreign }),
        missing: await create({ ...form(), replacesNumber: 999_999 }),
        sending: await create({ ...form(), replacesNumber: sending.number }),
      };

      for (const [response, number] of [
        [responses.foreign, foreign],
        [responses.missing, 999_999],
      ] as const) {
        expect(response.status).toBe(404);
        expect(response.body).toEqual({
          code: 'not_found',
          message: `Задание № ${number} не найдено`,
        });
      }
      expect(responses.sending.status).toBe(422);
      expect(responses.sending.body).toEqual({
        code: 'action_unavailable',
        message: `Исправленное задание создаётся только вместо отклонённого, а задание № ${sending.number} — «Передаётся».`,
      });
    });

    it('номер заменяемого задания не числом от 1 — 400 validation_error', async () => {
      for (const replacesNumber of [0, 1.5, '12']) {
        const response = await create({ ...form(), replacesNumber });

        expect(response.status).toBe(400);
        expect(apiErrorSchema.parse(response.body).details).toMatchObject({
          issues: [{ path: ['replacesNumber'] }],
        });
      }
    });
  });

  describe('доступ', () => {
    it('чужое и несуществующее задание — 404, как и номер не числом', async () => {
      const mine = initiatorTaskCardSchema.parse((await create(form())).body);

      for (const response of [
        await card(mine.number, otherInitiator),
        await card(999_999),
        await card(Number.MAX_SAFE_INTEGER),
      ]) {
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ code: 'not_found', message: 'Задание не найдено' });
      }
      expect(
        (await http(api.app).get('/api/initiator/tasks/abc').set('Cookie', initiator)).status,
      ).toBe(404);
    });

    it('оператор не может создать задание и открыть карточку инициатора — 403', async () => {
      const mine = initiatorTaskCardSchema.parse((await create(form())).body);

      const created = await create(form(), operator);
      const read = await card(mine.number, operator);

      expect(created.status).toBe(403);
      expect(read.status).toBe(403);
    });

    it('без сессии — 401', async () => {
      const response = await http(api.app).post('/api/initiator/tasks').send(form());

      expect(response.status).toBe(401);
    });
  });

  describe('журнал действий', () => {
    it('запись о создании нельзя изменить, удалить или стереть весь журнал', async () => {
      const created = initiatorTaskCardSchema.parse((await create(form())).body);
      const db = createDatabase(api.databaseUrl);
      try {
        const entry = () => db.selectFrom('audit_log').where('task_number', '=', created.number);

        await expect(
          db
            .updateTable('audit_log')
            .set({ summary: 'Исправлено задним числом' })
            .where('task_number', '=', created.number)
            .execute(),
        ).rejects.toThrow('Журнал действий только дополняется: UPDATE запрещено');
        await expect(
          db.deleteFrom('audit_log').where('task_number', '=', created.number).execute(),
        ).rejects.toThrow('Журнал действий только дополняется: DELETE запрещено');
        await expect(sql`TRUNCATE audit_log`.execute(db)).rejects.toThrow(
          'Журнал действий только дополняется: TRUNCATE запрещено',
        );
        expect(await entry().select('summary').execute()).toEqual([{ summary: 'Задание создано' }]);
      } finally {
        await db.destroy();
      }
    });
  });
});
