import {
  operatorQueueSchema,
  queueRecordResolutionSchema,
  type QueueReason,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';

/**
 * Уровень 2: «Отметить разобранным» запись очереди (ADR-0014, ADR-0016) на настоящем PostgreSQL.
 * Фонового процесса нет: записи появляются от сообщений исполнителя. Запись на задании идёт общим
 * порядком действий оператора: версия карточки в теле, `409 task_changed`, `422 action_unavailable`.
 */
describe('«Отметить разобранным» запись очереди', () => {
  let stand: ExchangeStand;

  beforeAll(async () => {
    // Исполнителя по этому адресу нет, и фоновых процессов нет: задание никто не отправляет.
    stand = await startExchangeStand({ workers: 0, executorUrl: 'http://127.0.0.1:9' });
  });

  afterAll(async () => {
    await stand?.close();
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
});
