import { randomUUID } from 'node:crypto';
import { apiErrorSchema, unparsedMessageListSchema } from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/db/database.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';

/** Токен исполнителя из `testSettings`. */
const EXECUTOR_TOKEN = 'test-executor-token';

interface SendOptions {
  token?: string | null;
  contentType?: string;
}

/**
 * Уровень 2: входящие сообщения исполнителя (ADR-0006, ADR-0018) на настоящем PostgreSQL.
 * Фонового процесса нет: задание движется только сообщениями. Итог виден в карточке инициатора,
 * вердикты сведений, записи очереди и неразобранные сообщения задания — в карточке оператора,
 * неразобранные без задания — на экране «Неразобранные сообщения», записи о сообщениях — в журнале
 * действий. Из БД проверки читают только то, чего API не отдаёт: все сохранённые сообщения,
 * в том числе разобранные приложением.
 */
describe('Входящие сообщения исполнителя', () => {
  let stand: ExchangeStand;
  let db: Database;

  beforeAll(async () => {
    // Исполнителя по этому адресу нет, и фоновых процессов нет: задание никто не отправляет.
    stand = await startExchangeStand({ workers: 0, executorUrl: 'http://127.0.0.1:9' });
    db = stand.db;
  });

  afterAll(async () => {
    await stand?.close();
  });

  /** Новое задание инициатора и его ключ операции (инициатор ключа не видит, исполнитель знает). */
  async function newTask() {
    const { number } = await stand.createTask();
    return { number, key: await stand.operationKey(number) };
  }

  const card = (number: number) => stand.card(number);
  const operatorCard = (number: number) => stand.operatorCard(number);

  /**
   * Сообщение так, как его шлёт исполнитель: тело — строкой, как пришло бы по сети.
   * `token: null` — без заголовка `Authorization`.
   */
  function send(
    body: string,
    { token = EXECUTOR_TOKEN, contentType = 'application/json' }: SendOptions = {},
  ) {
    const request = http(stand.api.app)
      .post('/api/executor/messages')
      .set('Content-Type', contentType);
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
  async function messageInfo(taskNumber: number) {
    return (await operatorCard(taskNumber)).journal.flatMap((entry) =>
      entry.type === 'info' && entry.source === 'message'
        ? [{ kind: entry.kind, seq: entry.seq, verdict: entry.verdict }]
        : [],
    );
  }

  /** Неразобранные сообщения задания — журнал обмена карточки оператора. */
  async function unparsedMessages(taskNumber: number) {
    return (await operatorCard(taskNumber)).journal.flatMap((entry) =>
      entry.type === 'message' ? [{ body: entry.body, parseResult: entry.parseResult }] : [],
    );
  }

  /** Записи журнала действий о сообщениях по заданию, старые первыми: все — от Системы. */
  async function messageJournal(taskNumber: number) {
    const entries = (await stand.audit({ kind: 'message' }))
      .filter((entry) => entry.taskNumber === taskNumber)
      .toReversed();
    expect(entries.every((entry) => entry.actor === null)).toBe(true);
    // Суть записи о сообщении — одна строка без моментов времени.
    return entries.flatMap((entry) => entry.text);
  }

  /** Последнее неразобранное сообщение — первое на экране «Неразобранные сообщения». */
  async function lastUnparsedMessage() {
    const response = await http(stand.api.app)
      .get('/api/operator/unparsed-messages?state=all')
      .set('Cookie', stand.operator);
    return unparsedMessageListSchema.parse(response.body).items[0];
  }

  async function lastUnparsed() {
    const last = await lastUnparsedMessage();
    return (
      last && {
        body: last.body,
        operationKey: last.operationKey,
        taskNumber: last.taskNumber,
        parseResult: last.parseResult,
      }
    );
  }

  /** Все сохранённые сообщения, и разобранные тоже: их экран неразобранных не показывает. */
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
        'Выплата произведена: платёжный документ ПП-7001, исполнено ',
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

  it('второй итог, не совпадающий с первым, — противоречие: задание сохраняет первый итог и попадает в очередь', async () => {
    const { number, key } = await newTask();
    await send(receiptMessage(key));
    await send(resultMessage(key));
    const before = await card(number);

    const response = await send(
      JSON.stringify({
        operationKey: key,
        messageNumber: 3,
        kind: 'rejection',
        rejection: { code: 'recipient_blocked', message: 'Получатель заблокирован' },
      }),
    );

    expect(response.status).toBe(204);
    const after = await card(number);
    expect(after.status).toBe('done');
    expect(after.result).toEqual(before.result);
    expect(after.timeline).toEqual(before.timeline);
    expect(
      (await operatorCard(number)).queueRecords.map(({ kind, summary }) => ({ kind, summary })),
    ).toEqual([
      {
        kind: 'contradiction',
        summary: 'Выплата могла не пройти · отказ: «Получатель заблокирован»',
      },
    ]);
    expect((await messageJournal(number)).at(-1)).toBe('Сообщение № 3: отказ — противоречие');
  });

  it('одно сообщение, доставленное несколько раз одновременно, применяется один раз', async () => {
    const { number, key } = await newTask();
    await send(receiptMessage(key));

    const responses = await Promise.all(Array.from({ length: 5 }, () => send(resultMessage(key))));

    expect(responses.map((response) => response.status)).toEqual([204, 204, 204, 204, 204]);
    const results = (await messageInfo(number)).filter((info) => info.kind === 'result');
    expect(results.map((info) => info.verdict).sort()).toEqual([
      'applied',
      'duplicate',
      'duplicate',
      'duplicate',
      'duplicate',
    ]);
    const done = await card(number);
    expect(done.status).toBe('done');
    expect(done.timeline).toHaveLength(3);
  });

  /** Тела, которые приложение не может разобрать; `{key}` — ключ операции задания. */
  const garbage = [
    {
      name: 'обрезанный JSON',
      body: '{"operationKey":"{key}","messageNumber":2,"kind":"result","result":{"paymentDocu',
      keyFound: true,
    },
    {
      name: 'JSON не по форме контракта',
      body: '{"operationKey":"{key}","messageNumber":2,"kind":"result"}',
      keyFound: true,
    },
    {
      name: 'номер сообщения не число',
      body: '{"operationKey":"{key}","messageNumber":"два","kind":"receipt","receipt":{"registeredAt":"2026-12-19T10:00:00Z"}}',
      keyFound: true,
    },
    {
      name: 'текст, а не JSON, с ключом внутри',
      body: 'Квитанция по операции {key}',
      contentType: 'text/plain',
      keyFound: true,
    },
    { name: 'текст без ключа', body: 'Ошибка 0x1F', contentType: 'text/plain', keyFound: false },
    { name: 'пустое тело', body: '', keyFound: false },
    {
      name: 'символ NUL, который PostgreSQL не хранит',
      body: '{"operationKey":"{key}","messageNumber":1,"kind":"receipt","receipt":{"registeredAt":"2026-12-19T10:00:00Z"},"note":"\\u0000"}',
      keyFound: true,
    },
  ];

  it.each(garbage)(
    'неразобранное ($name) — 204, сохранено в исходном виде как «не разобрано», задание не меняется',
    async ({ body: template, contentType, keyFound }) => {
      const { number, key } = await newTask();
      const body = template.replace('{key}', key);
      const before = await card(number);

      const response = await send(body, { contentType });

      expect(response.status).toBe(204);
      expect(await card(number)).toEqual(before);
      expect(await messageInfo(number)).toEqual([]);
      if (keyFound) {
        expect(await unparsedMessages(number)).toEqual([{ body, parseResult: 'unparsed' }]);
        expect(await messageJournal(number)).toEqual(['Сообщение исполнителя: не разобрано']);
      } else {
        expect(await unparsedMessages(number)).toEqual([]);
        expect(await lastUnparsed()).toEqual({
          body,
          operationKey: null,
          taskNumber: null,
          parseResult: 'unparsed',
        });
      }
    },
  );

  it('сообщение больше предела разбора — 204, сохранено усечённым с пометкой как «не разобрано», задание не меняется', async () => {
    const { number, key } = await newTask();
    const before = await card(number);
    const head = `Квитанция по операции ${key}. `;
    const body = head + 'x'.repeat(300 * 1024);

    const response = await send(body, { contentType: 'text/plain' });

    expect(response.status).toBe(204);
    const messages = await unparsedMessages(number);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.parseResult).toBe('unparsed');
    expect(messages[0]?.body.startsWith(head + 'xxx')).toBe(true);
    expect(messages[0]?.body.length).toBeLessThan(body.length);
    expect(messages[0]?.body).toMatch(/обрезано/);
    expect(await card(number)).toEqual(before);
  });

  it('незнакомый ключ операции — 204, сообщение сохранено с ключом и итогом «незнакомый ключ»', async () => {
    const key = randomUUID();
    const body = resultMessage(key);

    const response = await send(body);

    expect(response.status).toBe(204);
    expect(await lastUnparsed()).toEqual({
      body,
      operationKey: key,
      taskNumber: null,
      parseResult: 'unknown_key',
    });
    const last = await lastUnparsedMessage();
    const journal = (await stand.audit({ kind: 'message' })).filter(
      (entry) => entry.messageId === last?.id,
    );
    expect(
      journal.map(({ actor, object, text, taskNumber }) => ({ actor, object, text, taskNumber })),
    ).toEqual([
      {
        actor: null,
        object: 'executor_message',
        text: ['Сообщение исполнителя: незнакомый ключ операции'],
        taskNumber: null,
      },
    ]);
  });
});
