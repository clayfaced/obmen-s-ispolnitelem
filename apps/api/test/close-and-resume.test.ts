import {
  apiErrorSchema,
  operatorQueueSchema,
  operatorTaskCardSchema,
  operatorTaskListSchema,
  type QueueReason,
  taskChangedDetailsSchema,
  type TaskStatus,
  type TechState,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { insertTask } from './support/task-seeds.js';

/** Задание давнее: пороги очереди на стенде (1 и 2 мин) от его начала давно прошли. */
const HOUR_AGO_MS = 60 * 60 * 1_000;

/**
 * Уровень 2: «Считать выполненным» и «Возобновить доставку» (ADR-0008, ADR-0016) через HTTP API.
 * Задания вставлены прямо в БД в нужном состоянии; фонового процесса нет — их никто не возьмёт,
 * исполнитель недоступен по адресу.
 */
describe('«Считать выполненным» и «Возобновить доставку»', () => {
  let stand: ExchangeStand;
  let otherOperator: string;
  let seeded = 0;

  beforeAll(async () => {
    stand = await startExchangeStand({ workers: 0, executorUrl: 'http://127.0.0.1:9' });
    otherOperator = await signIn(stand.api.app, DEMO_LOGINS.otherOperator);
  });

  afterAll(async () => {
    await stand?.close();
  });

  async function seedTask(
    state: TaskStatus | TechState,
    options: { agoMs?: number; closedBy?: string } = {},
  ): Promise<number> {
    const at = new Date(Date.now() - (options.agoMs ?? 0)).toISOString();
    return insertTask(stand.db, {
      initiator: DEMO_LOGINS.initiator,
      recipientCode: 'RCP-002',
      amountKopecks: 700_00 + seeded++,
      state,
      createdAt: at,
      updatedAt: at,
      ...(options.closedBy === undefined ? {} : { closedBy: options.closedBy }),
    });
  }

  function considerDone(number: number, body: unknown, cookie = stand.operator) {
    return http(stand.api.app)
      .post(`/api/operator/tasks/${number}/consider-done`)
      .set('Cookie', cookie)
      .send(body as object);
  }

  function resume(number: number, body: unknown, cookie = stand.operator) {
    return http(stand.api.app)
      .post(`/api/operator/tasks/${number}/resume`)
      .set('Cookie', cookie)
      .send(body as object);
  }

  /** Номера заданий в группе очереди. */
  async function queueNumbers(reason: QueueReason): Promise<number[]> {
    const response = await http(stand.api.app)
      .get('/api/operator/queue')
      .set('Cookie', stand.operator);
    const group = operatorQueueSchema.parse(response.body).groups.find((g) => g.reason === reason);
    return (group?.items ?? []).flatMap((item) => (item.task === null ? [] : [item.task.number]));
  }

  describe('«Считать выполненным»', () => {
    it('снимает с контроля: «Закрыто без подтверждения», вместо попыток — запросы состояния, задание ушло из очереди, закрытие в журнале от оператора с причиной', async () => {
      const number = await seedTask('stopped_format_error');
      expect(await queueNumbers('format_error')).toContain(number);
      const before = await stand.operatorCard(number);

      const response = await considerDone(number, {
        version: before.version,
        reason: '  Выплачено платёжным поручением вручную  ',
      });

      expect(response.status).toBe(200);
      const card = operatorTaskCardSchema.parse(response.body);
      expect(card).toMatchObject({
        status: 'closed',
        techState: 'closed_without_receipt',
        version: before.version + 1,
        nextAction: { kind: 'status_query' },
        closure: {
          reason: 'Выплачено платёжным поручением вручную',
          closedBy: { name: 'Олег Миронов' },
        },
      });
      expect(card.actions.filter((action) => action.available).map((a) => a.action)).toEqual([
        'query_state',
        'resume',
      ]);
      expect(card.journal.at(-1)).toMatchObject({
        type: 'action',
        action: 'closed',
        actor: { name: 'Олег Миронов' },
        text: [
          'Оператор закрыл задание без подтверждения исполнителя. Причина: «Выплачено платёжным поручением вручную»',
        ],
        reason: 'Выплачено платёжным поручением вручную',
      });
      expect(await queueNumbers('format_error')).not.toContain(number);
    });

    it('инициатор видит закрытие с причиной, временем и именем закрывшего; задание — в фильтре «закрыто оператором»', async () => {
      const number = await seedTask('sending');
      const { version } = await stand.operatorCard(number);

      const closed = operatorTaskCardSchema.parse(
        (await considerDone(number, { version, reason: 'Подтверждено исполнителем по телефону' }))
          .body,
      );

      const initiatorCard = await stand.card(number);
      expect(initiatorCard).toMatchObject({
        status: 'closed',
        actionRequired: false,
        closure: {
          closedAt: closed.closure?.closedAt,
          reason: 'Подтверждено исполнителем по телефону',
          closedBy: 'Олег Миронов',
        },
        warning: { facts: [{ term: 'Кто закрыл', text: 'Олег Миронов' }] },
      });
      expect(initiatorCard.timeline.at(-1)?.text).toEqual([
        'Оператор закрыл задание без подтверждения исполнителя. Причина: «Подтверждено исполнителем по телефону»',
      ]);
      const list = await http(stand.api.app)
        .get('/api/operator/tasks')
        .query({ number, closedByOperator: 'true' })
        .set('Cookie', stand.operator);
      expect(operatorTaskListSchema.parse(list.body).items).toMatchObject([
        { number, closedByOperator: true },
      ]);
    });

    it('задание, которое исполнитель принял, — «снято с контроля, есть квитанция», дальше запросы состояния', async () => {
      const number = await seedTask('accepted');
      const { version } = await stand.operatorCard(number);

      const response = await considerDone(number, {
        version,
        reason: 'Результат подтверждён письмом',
      });

      expect(response.status).toBe(200);
      expect(operatorTaskCardSchema.parse(response.body)).toMatchObject({
        status: 'closed',
        techState: 'closed_with_receipt',
        nextAction: { kind: 'status_query' },
      });
    });

    it.each([
      ['done', 'Задание уже выполнено: результат получен от исполнителя.'],
      ['rejected', 'Исполнитель отказал, дальше решает инициатор. Снимать с контроля нечего.'],
      ['closed', 'Задание уже закрыто без подтверждения.'],
    ] as const)('в статусе %s недоступно: 422 с объяснением', async (state, message) => {
      const number = await seedTask(state);
      const { version } = await stand.operatorCard(number);

      const response = await considerDone(number, { version, reason: 'Причина' });

      expect(response.status).toBe(422);
      expect(apiErrorSchema.parse(response.body)).toEqual({ code: 'action_unavailable', message });
    });

    it('два оператора с одной версией: второй получает 409 с тем, что изменилось, закрывшим остаётся первый', async () => {
      const number = await seedTask('sending');
      const { version } = await stand.operatorCard(number);

      const first = await considerDone(number, { version, reason: 'Выплачено вручную' });
      const second = await considerDone(
        number,
        { version, reason: 'Исполнитель недоступен' },
        otherOperator,
      );

      expect(first.status).toBe(200);
      expect(second.status).toBe(409);
      const error = apiErrorSchema.parse(second.body);
      expect(error.message).toBe(
        'Задание изменилось: Оператор закрыл задание без подтверждения исполнителя. Причина: «Выплачено вручную».',
      );
      const details = taskChangedDetailsSchema.parse(error.details);
      expect(details.card.closure).toMatchObject({
        reason: 'Выплачено вручную',
        closedBy: { name: 'Олег Миронов' },
      });
      expect(details.changes).toMatchObject([
        { action: 'closed', actor: { name: 'Олег Миронов' }, reason: 'Выплачено вручную' },
      ]);
    });

    it('причина обязательна и не длиннее 1000 символов; запрос проверяется как у каждого действия', async () => {
      const number = await seedTask('sending');
      const { version } = await stand.operatorCard(number);

      const noReason = await considerDone(number, { version });
      const blank = await considerDone(number, { version, reason: ' \n ' });
      const long = await considerDone(number, { version, reason: 'я'.repeat(1001) });
      const noVersion = await considerDone(number, { reason: 'Причина' });
      const missing = await considerDone(2_000_000_000, { version: 1, reason: 'Причина' });
      const initiator = await considerDone(number, { version, reason: 'Причина' }, stand.initiator);
      const form = await http(stand.api.app)
        .post(`/api/operator/tasks/${number}/consider-done`)
        .set('Cookie', stand.operator)
        .type('form')
        .send(`version=${version}&reason=x`);

      for (const response of [noReason, blank]) {
        expect(response.status).toBe(400);
        expect(apiErrorSchema.parse(response.body)).toMatchObject({
          code: 'validation_error',
          message: 'Напишите причину',
        });
      }
      expect(apiErrorSchema.parse(long.body)).toMatchObject({
        code: 'validation_error',
        message: 'Причина не длиннее 1000 символов',
      });
      expect(apiErrorSchema.parse(noVersion.body).message).toBe(
        'Версия карточки — целое число от 1',
      );
      expect([
        long.status,
        noVersion.status,
        missing.status,
        initiator.status,
        form.status,
      ]).toEqual([400, 400, 404, 403, 415]);
      expect((await stand.operatorCard(number)).status).toBe('sending');
      // Ровно 1000 символов — ещё допустимо.
      const longest = await considerDone(number, { version, reason: 'я'.repeat(1000) });
      expect(longest.status).toBe(200);
    });
  });

  describe('«Возобновить доставку»', () => {
    it('без квитанции: «Передаётся», попытка сразу, «Долго не доставляется» отсчитывается заново', async () => {
      const number = await seedTask('closed_without_receipt', {
        agoMs: HOUR_AGO_MS,
        closedBy: DEMO_LOGINS.operator,
      });
      const { version } = await stand.operatorCard(number);
      const requestedAt = Date.now();

      const response = await resume(number, { version }, otherOperator);

      expect(response.status).toBe(200);
      const card = operatorTaskCardSchema.parse(response.body);
      expect(card).toMatchObject({
        status: 'sending',
        techState: 'awaiting_attempt',
        version: version + 1,
        nextAction: { kind: 'attempt' },
        closure: null,
      });
      expect(Date.parse(card.nextAction!.at)).toBeLessThanOrEqual(Date.now());
      // Пороги очереди — от возобновления, а не от создания часом раньше.
      expect(Date.parse(card.techStateSince)).toBeGreaterThanOrEqual(requestedAt - 1_000);
      expect(await queueNumbers('slow_delivery')).not.toContain(number);
      expect(card.journal.at(-1)).toMatchObject({
        type: 'action',
        action: 'resumed',
        actor: { name: 'Татьяна Белова' },
        text: ['Оператор возобновил доставку задания'],
      });
      const initiatorCard = await stand.card(number);
      expect(initiatorCard).toMatchObject({ status: 'sending', closure: null });
      expect(initiatorCard.timeline.at(-1)?.text).toEqual(['Оператор возобновил доставку задания']);
    });

    it('с квитанцией: «Принято исполнителем», запрос состояния сразу, «Нет результата» отсчитывается заново', async () => {
      const number = await seedTask('closed_with_receipt', { agoMs: HOUR_AGO_MS });
      const { version } = await stand.operatorCard(number);

      const response = await resume(number, { version });

      expect(response.status).toBe(200);
      const card = operatorTaskCardSchema.parse(response.body);
      expect(card).toMatchObject({
        status: 'accepted',
        techState: 'awaiting_result',
        nextAction: { kind: 'status_query' },
        closure: null,
      });
      expect(Date.parse(card.nextAction!.at)).toBeLessThanOrEqual(Date.now());
      expect(await queueNumbers('no_result')).not.toContain(number);
    });

    it.each(['sending', 'accepted', 'done', 'rejected'] as const)(
      'в статусе %s недоступно: 422 с объяснением',
      async (state) => {
        const number = await seedTask(state);
        const { version } = await stand.operatorCard(number);

        const response = await resume(number, { version });

        expect(response.status).toBe(422);
        expect(apiErrorSchema.parse(response.body)).toEqual({
          code: 'action_unavailable',
          message: 'Возобновить можно только задание в статусе «Закрыто без подтверждения».',
        });
      },
    );

    it('по устаревшей версии — 409: задание закрыли и возобновили, пока оператор решал', async () => {
      const number = await seedTask('closed');
      const { version } = await stand.operatorCard(number);
      expect((await resume(number, { version }, otherOperator)).status).toBe(200);

      const response = await resume(number, { version });

      expect(response.status).toBe(409);
      expect(apiErrorSchema.parse(response.body)).toMatchObject({
        code: 'task_changed',
        message: 'Задание изменилось: Оператор возобновил доставку задания.',
      });
    });
  });
});
