import {
  apiErrorSchema,
  taskChangedDetailsSchema,
  operatorQueueSchema,
  operatorTaskCardSchema,
  type TaskStatus,
  type TechState,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { type StubExecutor, startStubExecutor } from './support/stub-executor.js';
import { insertTask } from './support/task-seeds.js';

/**
 * Уровень 2: общий порядок действий оператора над заданием (ADR-0013, ADR-0016) на примере
 * «Повторить сейчас». Тело несёт версию карточки; устаревшая версия — `409 task_changed`,
 * недопустимое действие — `422 action_unavailable`, ответ — новая карточка.
 */
describe('Действия оператора: «Повторить сейчас»', () => {
  let stub: StubExecutor;
  let stand: ExchangeStand;
  let otherOperator: string;
  let seeded = 0;

  beforeAll(async () => {
    stub = await startStubExecutor();
    stand = await startExchangeStand({ executorUrl: stub.url, workers: 0 });
    otherOperator = await signIn(stand.api.app, DEMO_LOGINS.otherOperator);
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
    expect(error.message).toBe('Задание изменилось: Повторить сейчас — попытка уйдёт сразу.');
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
});
