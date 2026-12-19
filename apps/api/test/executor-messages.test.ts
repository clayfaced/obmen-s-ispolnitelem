import { randomUUID } from 'node:crypto';
import {
  apiErrorSchema,
  type InitiatorTaskCard,
  initiatorTaskCardSchema,
  recipientListSchema,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/db/database.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { startTestApi, type TestApi } from './support/test-api.js';

/** Токен исполнителя из `testSettings`. */
const EXECUTOR_TOKEN = 'test-executor-token';

interface SendOptions {
  token?: string | null;
  contentType?: string;
}

/**
 * Уровень 2: входящие сообщения исполнителя (ADR-0006, ADR-0018) на настоящем PostgreSQL.
 * Фонового процесса нет: задание движется только сообщениями. Итог виден в карточке инициатора;
 * исходный вид сообщений и вердикты сведений проверки читают из БД, пока нет карточки оператора
 * и экрана неразобранных сообщений.
 */
describe('Входящие сообщения исполнителя', () => {
  let api: TestApi;
  let db: Database;
  let initiator: string;
  let recipients: number[];
  let created = 0;

  beforeAll(async () => {
    api = await startTestApi();
    db = createDatabase(api.databaseUrl);
    initiator = await signIn(api.app, DEMO_LOGINS.initiator);
    const list = await http(api.app).get('/api/recipients').set('Cookie', initiator);
    recipients = recipientListSchema.parse(list.body).items.map((item) => item.id);
  });

  afterAll(async () => {
    await db?.destroy();
    await api?.close();
  });

  /** Новое задание инициатора и его ключ операции (инициатор ключа не видит, исполнитель знает). */
  async function newTask() {
    const n = created++;
    const response = await http(api.app)
      .post('/api/initiator/tasks')
      .set('Cookie', initiator)
      .send({
        submissionKey: randomUUID(),
        recipientId: recipients[n % recipients.length],
        amountKopecks: 2_000_00 + n,
        purpose: `Оплата по счёту № ${n + 1}`,
      });
    expect(response.status).toBe(201);
    const number = initiatorTaskCardSchema.parse(response.body).number;
    const row = await db
      .selectFrom('tasks')
      .select('operation_key')
      .where('number', '=', number)
      .executeTakeFirstOrThrow();
    return { number, key: row.operation_key };
  }

  async function card(number: number): Promise<InitiatorTaskCard> {
    const response = await http(api.app)
      .get(`/api/initiator/tasks/${number}`)
      .set('Cookie', initiator);
    return initiatorTaskCardSchema.parse(response.body);
  }

  /**
   * Сообщение так, как его шлёт исполнитель: тело — строкой, как пришло бы по сети.
   * `token: null` — без заголовка `Authorization`.
   */
  function send(
    body: string,
    { token = EXECUTOR_TOKEN, contentType = 'application/json' }: SendOptions = {},
  ) {
    const request = http(api.app).post('/api/executor/messages').set('Content-Type', contentType);
    if (token !== null) request.set('Authorization', `Bearer ${token}`);
    return request.send(body);
  }

  const receiptMessage = (operationKey: string, messageNumber = 1) =>
    JSON.stringify({
      operationKey,
      messageNumber,
      kind: 'receipt',
      receipt: { registeredAt: '2026-12-19T10:00:00.000Z' },
    });

  const resultMessage = (
    operationKey: string,
    messageNumber = 2,
    paymentDocumentNumber = 'ПП-7001',
  ) =>
    JSON.stringify({
      operationKey,
      messageNumber,
      kind: 'result',
      result: { paymentDocumentNumber, executedAt: '2026-12-19T10:00:10.000Z' },
    });

  /** Сведения из сообщений по заданию с вердиктами — журнал обмена карточки оператора. */
  function messageInfo(taskNumber: number) {
    return db
      .selectFrom('executor_info')
      .select(['kind', 'seq', 'verdict'])
      .where('task_number', '=', taskNumber)
      .where('source', '=', 'message')
      .orderBy('id')
      .execute();
  }

  /** Записи журнала действий о сообщениях по заданию. */
  async function messageJournal(taskNumber: number) {
    const rows = await db
      .selectFrom('audit_log')
      .select(['actor_id', 'summary'])
      .where('task_number', '=', taskNumber)
      .where('action', '=', 'message')
      .orderBy('id')
      .execute();
    expect(rows.every((row) => row.actor_id === null)).toBe(true);
    return rows.map((row) => row.summary);
  }

  function storedMessages() {
    return db
      .selectFrom('executor_messages')
      .select(['body', 'operation_key', 'task_number', 'parse_result'])
      .where('source', '=', 'message')
      .orderBy('id')
      .execute();
  }

  it('без токена и с неверным токеном — 401, сообщение не сохраняется', async () => {
    const { key } = await newTask();
    const before = await storedMessages();

    const missing = await send(receiptMessage(key), { token: null });
    const wrong = await send(receiptMessage(key), { token: 'wrong-token' });

    for (const response of [missing, wrong]) {
      expect(response.status).toBe(401);
      expect(apiErrorSchema.parse(response.body).code).toBe('unauthorized');
    }
    expect(await storedMessages()).toEqual(before);
  });

  it('квитанция применяется сразу: 204, задание «Принято исполнителем»', async () => {
    const { number, key } = await newTask();

    const response = await send(receiptMessage(key));

    expect(response.status).toBe(204);
    const accepted = await card(number);
    expect(accepted.status).toBe('accepted');
    expect(accepted.timeline.map((entry) => entry.text)).toEqual([
      ['Задание создано'],
      ['Исполнитель принял задание'],
    ]);
  });

  it('результат делает задание «Выполнено», не дожидаясь запроса состояния', async () => {
    const { number, key } = await newTask();
    await send(receiptMessage(key));

    const response = await send(resultMessage(key));

    expect(response.status).toBe(204);
    const done = await card(number);
    expect(done.status).toBe('done');
    expect(done.result).toEqual({
      paymentDocument: 'ПП-7001',
      executedAt: '2026-12-19T10:00:10.000Z',
    });
    expect(done.timeline.map((entry) => entry.text)).toEqual([
      ['Задание создано'],
      ['Исполнитель принял задание'],
      [
        'Выплата произведена: платёжный документ ПП-7001, исполнено в ',
        { at: '2026-12-19T10:00:10.000Z' },
      ],
    ]);
    expect(await messageJournal(number)).toEqual([
      'Сообщение № 1: квитанция — применено',
      'Сообщение № 2: результат — применено',
    ]);
  });

  it('сообщение с тем же номером — повтор: задание не меняется, сообщение и вердикт записаны', async () => {
    const { number, key } = await newTask();
    await send(receiptMessage(key));
    await send(resultMessage(key));
    const before = await card(number);

    const response = await send(resultMessage(key));

    expect(response.status).toBe(204);
    expect(await card(number)).toEqual(before);
    expect(await messageInfo(number)).toEqual([
      { kind: 'receipt', seq: 1, verdict: 'applied' },
      { kind: 'result', seq: 2, verdict: 'applied' },
      { kind: 'result', seq: 2, verdict: 'duplicate' },
    ]);
    expect((await messageJournal(number)).at(-1)).toBe('Сообщение № 2: результат — повтор');
  });

  it('устаревшее сообщение не меняет статус: квитанция после результата', async () => {
    const { number, key } = await newTask();
    await send(resultMessage(key));
    const before = await card(number);
    expect(before.status).toBe('done');

    const response = await send(receiptMessage(key));

    expect(response.status).toBe(204);
    expect(await card(number)).toEqual(before);
    expect(await messageInfo(number)).toEqual([
      { kind: 'result', seq: 2, verdict: 'applied' },
      { kind: 'receipt', seq: 1, verdict: 'stale' },
    ]);
  });
});
