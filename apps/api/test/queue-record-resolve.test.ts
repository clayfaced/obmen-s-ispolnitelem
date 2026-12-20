import {
  apiErrorSchema,
  operatorQueueSchema,
  operatorTaskCardSchema,
  queueRecordResolutionSchema,
  type QueueReason,
  reconciliationRunSchema,
  taskChangedDetailsSchema,
} from '@obmen/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { operationState, type StubExecutor, startStubExecutor } from './support/stub-executor.js';
import { insertTask } from './support/task-seeds.js';

/**
 * Уровень 2: «Отметить разобранным» запись очереди (ADR-0014, ADR-0016) на настоящем PostgreSQL.
 * Фонового процесса нет: записи появляются от сообщений исполнителя и сверки с заглушкой
 * исполнителя. Запись на задании идёт общим порядком действий оператора: версия карточки в теле,
 * `409 task_changed`, `422 action_unavailable`.
 */
describe('«Отметить разобранным» запись очереди', () => {
  let stub: StubExecutor;
  let stand: ExchangeStand;
  let otherOperator: string;

  beforeAll(async () => {
    // Фоновых процессов нет: задание никто не отправляет, заглушка отвечает только на сверку.
    stub = await startStubExecutor();
    stand = await startExchangeStand({ workers: 0, executorUrl: stub.url });
    otherOperator = await signIn(stand.api.app, DEMO_LOGINS.otherOperator);
  });

  afterAll(async () => {
    await stand?.close();
    await stub?.close();
  });

  /**
   * Задание «Выполнено» с записью «Противоречивые сведения»: исполнитель прислал результат,
   * затем отказ.
   */
  async function contradictedTask() {
    const { number } = await stand.createTask();
    const operationKey = await stand.operationKey(number);
    await stand.sendMessage({
      operationKey,
      messageNumber: 1,
      kind: 'result',
      result: { paymentDocumentNumber: 'ПП-7001', executedAt: '2026-12-19T10:00:10.000Z' },
    });
    await stand.sendMessage({
      operationKey,
      messageNumber: 2,
      kind: 'rejection',
      rejection: { code: 'payment_returned', message: 'Выплата возвращена банком получателя' },
    });
    const card = await stand.operatorCard(number);
    const record = card.queueRecords.find((candidate) => candidate.kind === 'contradiction');
    if (record === undefined) throw new Error(`У задания № ${number} нет противоречия`);
    return { number, card, record };
  }

  function resolve(id: string, body: unknown, cookie = stand.operator) {
    return http(stand.api.app)
      .post(`/api/operator/queue-records/${id}/resolve`)
      .set('Cookie', cookie)
      .send(body as object);
  }

  async function queueNumbers(reason: QueueReason) {
    const response = await http(stand.api.app)
      .get('/api/operator/queue')
      .set('Cookie', stand.operator);
    const group = operatorQueueSchema.parse(response.body).groups.find((g) => g.reason === reason);
    return group?.items.map((item) => item.task?.number) ?? [];
  }

  it('противоречивые сведения: запись разобрана с автором, временем и комментарием, статус прежний, версия карточки новая, запись ушла из очереди', async () => {
    const { number, card: before, record } = await contradictedTask();
    expect(await queueNumbers('contradiction')).toContain(number);

    const response = await resolve(record.id, {
      version: before.version,
      comment: '  Исполнитель подтвердил возврат, выплату повторит инициатор  ',
    });

    expect(response.status).toBe(200);
    const { record: resolved, card } = queueRecordResolutionSchema.parse(response.body);
    expect(resolved).toMatchObject({
      id: record.id,
      kind: 'contradiction',
      taskNumber: number,
      summary: record.summary,
      resolution: {
        by: { name: 'Олег Миронов' },
        comment: 'Исполнитель подтвердил возврат, выплату повторит инициатор',
      },
    });
    expect(card).toMatchObject({
      number,
      status: before.status,
      techState: before.techState,
      result: before.result,
      version: before.version + 1,
      queueRecords: [],
    });
    expect(card?.journal.at(-1)).toMatchObject({
      type: 'action',
      action: 'resolved',
      actor: { name: 'Олег Миронов' },
      text: ['Противоречивые сведения отмечены разобранными'],
      reason: 'Исполнитель подтвердил возврат, выплату повторит инициатор',
    });
    expect(card?.journal.at(-1)?.at).toBe(resolved.resolution.at);
    expect(await stand.operatorCard(number)).toEqual(card);
    expect(await queueNumbers('contradiction')).not.toContain(number);
  });

  it('два оператора с одной версией: второй получает 409 task_changed со свежей карточкой и разбором первого', async () => {
    const { number, card: before, record } = await contradictedTask();

    const first = await resolve(record.id, { version: before.version, comment: 'Разобрал первым' });
    const second = await resolve(
      record.id,
      { version: before.version, comment: 'Разобрала второй' },
      otherOperator,
    );

    expect(first.status).toBe(200);
    expect(second.status).toBe(409);
    const error = apiErrorSchema.parse(second.body);
    expect(error).toMatchObject({
      code: 'task_changed',
      message: 'Задание изменилось: Противоречивые сведения отмечены разобранными.',
    });
    const details = taskChangedDetailsSchema.parse(error.details);
    expect(details.card).toEqual(queueRecordResolutionSchema.parse(first.body).card);
    expect(details.changes).toEqual([
      expect.objectContaining({
        action: 'resolved',
        actor: expect.objectContaining({ name: 'Олег Миронов' }) as unknown,
        reason: 'Разобрал первым',
      }),
    ]);
    const journal = (await stand.operatorCard(number)).journal;
    expect(
      journal.filter((entry) => entry.type === 'action' && entry.action === 'resolved'),
    ).toHaveLength(1);
  });

  it('уже разобранная запись — 422 action_unavailable с тем, кто её разобрал', async () => {
    const { number, card: before, record } = await contradictedTask();
    const first = await resolve(record.id, { version: before.version, comment: 'Разобрано' });
    const { version } = operatorTaskCardSchema.parse(
      queueRecordResolutionSchema.parse(first.body).card,
    );

    const again = await resolve(record.id, { version, comment: 'Ещё раз' }, otherOperator);

    expect(again.status).toBe(422);
    expect(apiErrorSchema.parse(again.body)).toEqual({
      code: 'action_unavailable',
      message: 'Эту запись уже отметили разобранной: Олег Миронов.',
    });
    expect((await stand.operatorCard(number)).version).toBe(version);
  });

  it('сведения после закрытия снимаются тем же действием: задание остаётся «Закрыто без подтверждения»', async () => {
    const at = new Date().toISOString();
    const number = await insertTask(stand.db, {
      initiator: DEMO_LOGINS.initiator,
      recipientCode: 'RCP-002',
      amountKopecks: 777_00,
      state: 'closed_without_receipt',
      createdAt: at,
      updatedAt: at,
      closedBy: DEMO_LOGINS.operator,
    });
    await stand.sendMessage({
      operationKey: await stand.operationKey(number),
      messageNumber: 1,
      kind: 'receipt',
      receipt: { registeredAt: at },
    });
    const before = await stand.operatorCard(number);
    const [record] = before.queueRecords;
    expect(record?.kind).toBe('after_close');

    const response = await resolve(record!.id, {
      version: before.version,
      comment: 'Выплату провели вручную, исполнителю сообщили',
    });

    expect(response.status).toBe(200);
    const { card } = queueRecordResolutionSchema.parse(response.body);
    expect(card).toMatchObject({ status: 'closed', queueRecords: [], version: before.version + 1 });
    expect(card?.journal.at(-1)).toMatchObject({
      action: 'resolved',
      text: ['Сведения после закрытия отмечены разобранными'],
    });
    expect(await queueNumbers('after_close')).not.toContain(number);
  });

  it('расхождение без задания разбирается без версии карточки: карточки в ответе нет', async () => {
    const operationKey = randomUUID();
    // Сверка за день в прошлом, где заданий нет: у исполнителя операция, которой нет у нас.
    const registeredAt = '2026-01-15T10:00:00.000Z';
    stub.respondToList(() => ({
      status: 200,
      body: {
        items: [
          { ...operationState(operationKey, 'accepted', { registeredAt }), executionCount: 0 },
        ],
        nextCursor: null,
      },
    }));
    const started = await http(stand.api.app)
      .post('/api/operator/reconciliations')
      .set('Cookie', stand.operator)
      .send({ from: '2026-01-15T00:00:00.000Z', to: '2026-01-16T00:00:00.000Z' });
    expect(started.status, JSON.stringify(started.body)).toBe(201);
    const [mismatch] = reconciliationRunSchema.parse(started.body).mismatches;
    expect(mismatch).toMatchObject({ category: 'unknown_operation', operationKey });
    const id = mismatch!.record!.id;

    const response = await resolve(id, { comment: 'Тестовая операция исполнителя' });
    const again = await resolve(id, { comment: 'Ещё раз' }, otherOperator);

    expect(response.status).toBe(200);
    expect(queueRecordResolutionSchema.parse(response.body)).toMatchObject({
      record: {
        id,
        kind: 'discrepancy',
        taskNumber: null,
        operationKey,
        critical: false,
        resolution: { by: { name: 'Олег Миронов' }, comment: 'Тестовая операция исполнителя' },
      },
      card: null,
    });
    expect(again.status).toBe(422);
    expect(apiErrorSchema.parse(again.body).message).toBe(
      'Эту запись уже отметили разобранной: Олег Миронов.',
    );
    const queue = operatorQueueSchema.parse(
      (await http(stand.api.app).get('/api/operator/queue').set('Cookie', stand.operator)).body,
    );
    const discrepancies = queue.groups.find((group) => group.reason === 'discrepancy');
    expect(discrepancies?.items.map((item) => item.operationKey)).not.toContain(operationKey);
  });

  it('запрос проверяется: комментарий обязателен, у записи на задании — версия карточки, запись существует, роль оператора, JSON', async () => {
    const { number, card, record } = await contradictedTask();
    const { version } = card;

    const responses = {
      noComment: await resolve(record.id, { version }),
      blank: await resolve(record.id, { version, comment: '   ' }),
      tooLong: await resolve(record.id, { version, comment: 'а'.repeat(1001) }),
      noVersion: await resolve(record.id, { comment: 'Без версии' }),
      missing: await resolve('9000000000', { version, comment: 'Нет такой' }),
      notId: await resolve('abc', { version, comment: 'Не идентификатор' }),
      initiator: await resolve(record.id, { version, comment: 'Инициатор' }, stand.initiator),
      form: await http(stand.api.app)
        .post(`/api/operator/queue-records/${record.id}/resolve`)
        .set('Cookie', stand.operator)
        .type('form')
        .send(`version=${version}&comment=Форма`),
    };

    const messages = Object.fromEntries(
      Object.entries(responses).map(([name, response]) => [
        name,
        [response.status, apiErrorSchema.parse(response.body).message],
      ]),
    );
    expect(messages).toMatchObject({
      noComment: [400, 'Напишите комментарий'],
      blank: [400, 'Напишите комментарий'],
      tooLong: [400, 'Комментарий не длиннее 1000 символов'],
      noVersion: [400, 'Версия карточки — целое число от 1'],
      missing: [404, 'Запись очереди не найдена'],
      notId: [404, 'Запись очереди не найдена'],
      initiator: [403, expect.any(String)],
      form: [415, expect.any(String)],
    });
    // Ни один отвергнутый запрос запись не тронул.
    expect((await stand.operatorCard(number)).queueRecords).toEqual(card.queueRecords);
  });
});
