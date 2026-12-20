import type { INestApplicationContext } from '@nestjs/common';
import {
  apiErrorSchema,
  operatorQueueSchema,
  operatorTaskCardSchema,
  type QueueReason,
  taskChangedDetailsSchema,
  type TaskStatus,
  type TechState,
} from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorkerApp } from '../src/worker-app.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { testSettings } from './support/settings.js';
import { onAttempt, type StubExecutor, startStubExecutor } from './support/stub-executor.js';
import { insertTask } from './support/task-seeds.js';
import { UNTIL } from './support/wait.js';

/**
 * Уровень 2: общий порядок действий оператора над заданием (ADR-0013, ADR-0016) на примере
 * «Повторить сейчас». Тело несёт версию карточки; устаревшая версия — `409 task_changed`,
 * недопустимое действие — `422 action_unavailable`, ответ — новая карточка.
 */
describe('Действия оператора: «Повторить сейчас»', () => {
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
  async function seedTask(state: TaskStatus | TechState): Promise<number> {
    const at = new Date().toISOString();
    return insertTask(stand.db, {
      initiator: DEMO_LOGINS.initiator,
      recipientCode: 'RCP-001',
      amountKopecks: 500_00 + seeded++,
      state,
      createdAt: at,
      updatedAt: at,
    });
  }

  function retryNow(number: number, body: unknown, cookie = stand.operator) {
    return http(stand.api.app)
      .post(`/api/operator/tasks/${number}/retry-now`)
      .set('Cookie', cookie)
      .send(body as object);
  }

  /** Элемент очереди задания в причине `reason`. */
  async function queueItem(number: number, reason: QueueReason) {
    const response = await http(stand.api.app)
      .get('/api/operator/queue')
      .set('Cookie', stand.operator);
    const group = operatorQueueSchema.parse(response.body).groups.find((g) => g.reason === reason);
    return group?.items.find((item) => item.task?.number === number);
  }

  it('после ошибки формата: ответ — новая карточка, попытка сейчас, остановка снята, действие в журнале от оператора', async () => {
    const number = await seedTask('stopped_format_error');
    const before = await stand.operatorCard(number);

    const response = await retryNow(number, { version: before.version });

    expect(response.status).toBe(200);
    const card = operatorTaskCardSchema.parse(response.body);
    expect(card).toMatchObject({
      number,
      status: 'sending',
      techState: 'awaiting_attempt',
      nextAction: { kind: 'attempt' },
      version: before.version + 1,
    });
    expect(Date.parse(card.nextAction!.at)).toBeLessThanOrEqual(Date.now());
    expect(card.journal.at(-1)).toMatchObject({
      type: 'action',
      action: 'retry_now',
      actor: { name: 'Олег Миронов' },
      text: ['Повторить сейчас — попытка уйдёт сразу'],
    });
    // Ошибка формата уходит из очереди сама, когда ручной повтор прошёл.
    const queue = operatorQueueSchema.parse(
      (await http(stand.api.app).get('/api/operator/queue').set('Cookie', stand.operator)).body,
    );
    const formatErrors = queue.groups.find((group) => group.reason === 'format_error');
    expect(formatErrors?.items.map((item) => item.task?.number)).not.toContain(number);
  });

  it('недопустимое действие — 422 action_unavailable с объяснением ядра', async () => {
    const number = await seedTask('accepted');
    const { version } = await stand.operatorCard(number);

    const response = await retryNow(number, { version });

    expect(response.status).toBe(422);
    expect(apiErrorSchema.parse(response.body)).toEqual({
      code: 'action_unavailable',
      message:
        'Исполнитель уже принял задание: ручной повтор ничего не ускорит и ничего нового не скажет. Чтобы узнать исход, нажмите «Запросить состояние».',
    });
    expect((await stand.operatorCard(number)).journal.map((entry) => entry.type)).not.toContain(
      'action',
    );
  });

  it('два оператора с одной версией: второй получает 409 task_changed со свежей карточкой и тем, что изменилось', async () => {
    const number = await seedTask('stopped_format_error');
    const { version } = await stand.operatorCard(number);

    const first = await retryNow(number, { version });
    const second = await retryNow(number, { version }, otherOperator);

    expect(first.status).toBe(200);
    expect(second.status).toBe(409);
    const error = apiErrorSchema.parse(second.body);
    expect(error.code).toBe('task_changed');
    expect(error.message).toBe('Задание изменилось: повторить сейчас — попытка уйдёт сразу.');
    const details = taskChangedDetailsSchema.parse(error.details);
    expect(details.card).toEqual(operatorTaskCardSchema.parse(first.body));
    expect(details.changes).toEqual([
      expect.objectContaining({
        type: 'action',
        action: 'retry_now',
        actor: expect.objectContaining({ name: 'Олег Миронов' }) as unknown,
        text: ['Повторить сейчас — попытка уйдёт сразу'],
      }),
    ]);
  });

  it('быстрое действие из строки очереди: версия строки принимается, а если задание с тех пор изменилось — 409', async () => {
    const seen = await queueItem(await seedTask('stopped_format_error'), 'format_error');
    const other = await queueItem(await seedTask('stopped_format_error'), 'format_error');
    const number = other!.task!.number;
    // Пока оператор смотрел на строку, другой оператор уже повторил задание.
    expect((await retryNow(number, { version: other!.task!.version }, otherOperator)).status).toBe(
      200,
    );

    const fresh = await retryNow(seen!.task!.number, { version: seen!.task!.version });
    const stale = await retryNow(number, { version: other!.task!.version });

    expect(fresh.status).toBe(200);
    expect(stale.status).toBe(409);
    expect(apiErrorSchema.parse(stale.body).code).toBe('task_changed');
  });

  it('автоповторы без новых сведений версию не меняют: оператор действует на задании, которое повторяется', async () => {
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);
    stub.respond(
      key,
      onAttempt(() => ({ status: 503 })),
    );
    const seen = await stand.operatorCard(created.number);
    worker = await createWorkerApp(testSettings({ ...stand.workerEnv, LOG_LEVEL: 'error' }));
    await worker.init();

    // Пауза автоповтора на стенде — 1–2 с: за это время задание повторяется не раз.
    await vi.waitFor(() => expect(stub.received(key, 'attempt').length).toBeGreaterThan(2), UNTIL);
    const response = await retryNow(created.number, { version: seen.version });

    expect(response.status).toBe(200);
    const card = operatorTaskCardSchema.parse(response.body);
    expect(card.version).toBe(seen.version);
    expect(card.journal.filter((entry) => entry.type === 'attempt').length).toBeGreaterThan(2);
  });

  it('запросы состояния без новых сведений версию не меняют: проверка версии их не замечает', async () => {
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);
    // Заглушка по умолчанию: квитанция, затем на каждый запрос состояния — снова «принята».
    worker = await createWorkerApp(testSettings({ ...stand.workerEnv, LOG_LEVEL: 'error' }));
    await worker.init();
    const accepted = await vi.waitFor(async () => {
      const card = await stand.operatorCard(created.number);
      expect(card.status).toBe('accepted');
      return card;
    }, UNTIL);
    const queriesBefore = stub.received(key, 'status_query').length;

    await vi.waitFor(
      () => expect(stub.received(key, 'status_query').length).toBeGreaterThan(queriesBefore + 1),
      UNTIL,
    );
    // Версия прежняя: действие отвергается только недоступностью, а не «Задание изменилось».
    const response = await retryNow(created.number, { version: accepted.version });

    expect(response.status).toBe(422);
    expect(apiErrorSchema.parse(response.body).code).toBe('action_unavailable');
    expect((await stand.operatorCard(created.number)).version).toBe(accepted.version);
  });

  it('запрос проверяется: тело с версией карточки, задание существует, роль оператора, JSON', async () => {
    const number = await seedTask('stopped_format_error');

    const noVersion = await retryNow(number, {});
    const notInteger = await retryNow(number, { version: 1.5 });
    const missing = await retryNow(2_000_000_000, { version: 1 });
    const initiator = await retryNow(number, { version: 1 }, stand.initiator);
    const form = await http(stand.api.app)
      .post(`/api/operator/tasks/${number}/retry-now`)
      .set('Cookie', stand.operator)
      .type('form')
      .send('version=1');

    for (const response of [noVersion, notInteger]) {
      expect(response.status).toBe(400);
      expect(apiErrorSchema.parse(response.body)).toMatchObject({
        code: 'validation_error',
        message: 'Версия карточки — целое число от 1',
      });
    }
    expect([missing.status, initiator.status, form.status]).toEqual([404, 403, 415]);
    // Ни один отвергнутый запрос задание не тронул.
    expect((await stand.operatorCard(number)).techState).toBe('stopped_format_error');
  });
});
