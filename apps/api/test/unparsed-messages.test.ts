import { randomUUID } from 'node:crypto';
import {
  alreadyResolvedDetailsSchema,
  apiErrorSchema,
  operatorCountersSchema,
  unparsedMessageListSchema,
  unparsedMessageSchema,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';

/** Токен исполнителя из `testSettings`. */
const EXECUTOR_TOKEN = 'test-executor-token';

/**
 * Уровень 2: экран «Неразобранные сообщения» (ADR-0007, ADR-0014, ADR-0018) на настоящем
 * PostgreSQL. Сообщения приходят так, как их шлёт исполнитель, — `POST /api/executor/messages`;
 * фонового процесса нет. Ответы на попытку и на запрос состояния, которые не разобраны, —
 * в `executor-replies.test.ts`: там их даёт заглушка исполнителя.
 */
describe('Неразобранные сообщения', () => {
  let stand: ExchangeStand;
  let otherOperator: string;

  beforeAll(async () => {
    // Исполнителя по этому адресу нет, и фоновых процессов нет: задание никто не отправляет.
    stand = await startExchangeStand({ workers: 0, executorUrl: 'http://127.0.0.1:9' });
    otherOperator = await signIn(stand.api.app, DEMO_LOGINS.otherOperator);
  });

  afterAll(async () => {
    await stand?.close();
  });

  /** Тело сообщения как пришло бы по сети: строкой, с токеном исполнителя. */
  async function send(body: string) {
    const response = await http(stand.api.app)
      .post('/api/executor/messages')
      .set('Authorization', `Bearer ${EXECUTOR_TOKEN}`)
      .set('Content-Type', 'application/json')
      .send(body);
    expect(response.status).toBe(204);
  }

  async function list(query = '') {
    const response = await http(stand.api.app)
      .get(`/api/operator/unparsed-messages${query}`)
      .set('Cookie', stand.operator);
    expect(response.status).toBe(200);
    return unparsedMessageListSchema.parse(response.body);
  }

  /** Сообщения с меткой в тексте — только те, что прислала эта проверка, в порядке списка. */
  async function marked(marker: string, state = 'all') {
    return (await list(`?state=${state}&size=100`)).items.filter((item) =>
      item.body.includes(marker),
    );
  }

  function resolve(id: string, body: unknown, cookie = stand.operator) {
    return http(stand.api.app)
      .post(`/api/operator/unparsed-messages/${id}/resolve`)
      .set('Cookie', cookie)
      .send(body as object);
  }

  /** Записи журнала действий о разборе сообщения. */
  async function resolvedAudit(messageId: string) {
    return (await stand.audit({ kind: 'resolved' })).filter(
      (entry) => entry.messageId === messageId,
    );
  }

  async function unparsedCount() {
    const response = await http(stand.api.app)
      .get('/api/operator/counters')
      .set('Cookie', stand.operator);
    return operatorCountersSchema.parse(response.body).unparsedMessages;
  }

  /** Метка сообщений одной проверки. Не UUID: иначе приложение примет её за ключ операции. */
  const newMarker = () => `метка-${randomUUID().replaceAll('-', '')}`;

  /** Сообщение с меткой, которое приложение не разберёт: JSON оборван. */
  const garbled = (marker: string, operationKey?: string) =>
    operationKey === undefined
      ? `Сервис перегружен ${marker}`
      : `{"operationKey":"${operationKey}","messageNumber":2,"kind":"result","note":"${marker}","res`;

  it('мусор с ключом задания, незнакомый ключ и мусор без ключа — в «Не разобраны», новые первыми: текст как пришёл, время прихода, источник, ключ и задание', async () => {
    const marker = newMarker();
    const { number } = await stand.createTask();
    const key = await stand.operationKey(number);
    const unknownKey = randomUUID();
    const unknown = JSON.stringify({
      operationKey: unknownKey,
      messageNumber: 1,
      kind: 'receipt',
      receipt: { registeredAt: '2026-12-19T10:00:00.000Z' },
      note: marker,
    });
    const startedAt = Date.now();

    await send(garbled(marker, key));
    await send(unknown);
    await send(garbled(marker));

    const items = await marked(marker, 'unresolved');
    expect(items.map(({ id: _id, receivedAt: _at, ...item }) => item)).toEqual([
      {
        source: 'message',
        sourceLabel: 'Сообщение исполнителя',
        parseResult: 'unparsed',
        parseResultLabel: 'не разобрано',
        body: garbled(marker),
        operationKey: null,
        taskNumber: null,
        resolution: null,
      },
      {
        source: 'message',
        sourceLabel: 'Сообщение исполнителя',
        parseResult: 'unknown_key',
        parseResultLabel: 'незнакомый ключ операции',
        body: unknown,
        operationKey: unknownKey,
        taskNumber: null,
        resolution: null,
      },
      {
        source: 'message',
        sourceLabel: 'Сообщение исполнителя',
        parseResult: 'unparsed',
        parseResultLabel: 'не разобрано',
        body: garbled(marker, key),
        operationKey: key,
        taskNumber: number,
        resolution: null,
      },
    ]);
    const times = items.map((item) => Date.parse(item.receivedAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    for (const time of times) {
      expect(time).toBeGreaterThanOrEqual(startedAt - 1_000);
      expect(time).toBeLessThanOrEqual(Date.now() + 1_000);
    }
  });

  it('«Отметить разобранным» с комментарием: сообщение переходит в «Разобраны» с автором, временем и комментарием, счётчик уменьшается, в журнале — запись оператора', async () => {
    const marker = newMarker();
    const { number } = await stand.createTask();
    await send(garbled(marker, await stand.operationKey(number)));
    const [message] = await marked(marker);
    const before = await unparsedCount();
    const startedAt = Date.now();

    const response = await resolve(message!.id, {
      comment: '  Результат пришёл запросом состояния, задание выполнено  ',
    });

    expect(response.status).toBe(200);
    const resolved = unparsedMessageSchema.parse(response.body);
    expect(resolved).toEqual({
      ...message,
      resolution: {
        by: { id: expect.any(Number) as unknown, name: 'Олег Миронов' },
        at: expect.any(String) as unknown,
        comment: 'Результат пришёл запросом состояния, задание выполнено',
      },
    });
    const resolvedAt = Date.parse(resolved.resolution!.at);
    expect(resolvedAt).toBeGreaterThanOrEqual(startedAt - 1_000);
    expect(resolvedAt).toBeLessThanOrEqual(Date.now() + 1_000);

    expect(await unparsedCount()).toBe(before - 1);
    expect(await marked(marker, 'unresolved')).toEqual([]);
    expect(await marked(marker, 'resolved')).toEqual([resolved]);
    expect(await marked(marker, 'all')).toEqual([resolved]);

    // Карточка задания: разбор виден у сообщения и действием оператора в журнале обмена.
    const journal = (await stand.operatorCard(number)).journal;
    expect(journal.find((entry) => entry.type === 'message')).toMatchObject({
      id: message!.id,
      resolution: resolved.resolution,
    });
    expect(
      journal.flatMap((entry) =>
        entry.type === 'action' && entry.action === 'resolved'
          ? [{ actor: entry.actor?.name, text: entry.text, reason: entry.reason }]
          : [],
      ),
    ).toEqual([
      {
        actor: 'Олег Миронов',
        text: ['Сообщение исполнителя отмечено разобранным'],
        reason: 'Результат пришёл запросом состояния, задание выполнено',
      },
    ]);

    const audit = await resolvedAudit(message!.id);
    expect(
      audit.map(({ actor, kind, object, taskNumber, text, reason }) => ({
        actorId: actor?.id,
        kind,
        object,
        taskNumber,
        text,
        reason,
      })),
    ).toEqual([
      {
        actorId: resolved.resolution!.by.id,
        kind: 'resolved',
        object: 'executor_message',
        taskNumber: number,
        text: ['Сообщение исполнителя отмечено разобранным'],
        reason: 'Результат пришёл запросом состояния, задание выполнено',
      },
    ]);
  });

  it.each([
    ['без комментария', {}, 'Напишите комментарий'],
    ['пустой комментарий', { comment: '' }, 'Напишите комментарий'],
    ['одни пробелы', { comment: '  \n ' }, 'Напишите комментарий'],
    [
      'длиннее 1000 символов',
      { comment: 'я'.repeat(1001) },
      'Комментарий не длиннее 1000 символов',
    ],
  ])('%s — 400 validation_error, сообщение остаётся неразобранным', async (_case, body, text) => {
    const marker = newMarker();
    await send(garbled(marker));
    const [message] = await marked(marker);

    const response = await resolve(message!.id, body);

    expect(response.status).toBe(400);
    expect(apiErrorSchema.parse(response.body)).toMatchObject({
      code: 'validation_error',
      message: text,
    });
    expect(await marked(marker, 'unresolved')).toEqual([message]);
  });

  it('ровно 1000 символов после обрезки пробелов — проходит', async () => {
    const marker = newMarker();
    await send(garbled(marker));
    const [message] = await marked(marker);

    const response = await resolve(message!.id, { comment: ` ${'я'.repeat(1000)} ` });

    expect(response.status).toBe(200);
    expect(unparsedMessageSchema.parse(response.body).resolution?.comment).toBe('я'.repeat(1000));
  });

  it('два оператора отмечают одно сообщение одновременно: проходит один, второй получает 422 с разбором первого', async () => {
    const marker = newMarker();
    await send(garbled(marker));
    const [message] = await marked(marker);

    const responses = await Promise.all([
      resolve(message!.id, { comment: 'Разобрал Миронов' }),
      resolve(message!.id, { comment: 'Разобрала Белова' }, otherOperator),
    ]);

    expect(responses.map((response) => response.status).sort()).toEqual([200, 422]);
    const winner = unparsedMessageSchema.parse(responses.find((r) => r.status === 200)?.body);
    const refused = apiErrorSchema.parse(responses.find((r) => r.status === 422)?.body);
    expect(refused).toMatchObject({
      code: 'action_unavailable',
      message: `Уже отмечено разобранным: ${winner.resolution?.by.name}.`,
    });
    expect(alreadyResolvedDetailsSchema.parse(refused.details)).toEqual({ message: winner });

    // Разбор не перезаписывается и позже.
    const again = await resolve(message!.id, { comment: 'Ещё раз' });
    expect(again.status).toBe(422);
    expect(await marked(marker)).toEqual([winner]);
    const audit = await resolvedAudit(message!.id);
    expect(audit.map(({ reason }) => reason)).toEqual([winner.resolution?.comment]);
  });

  it('разобранное приложением, несуществующее и не идентификатор — 404', async () => {
    const { number } = await stand.createTask();
    const key = await stand.operationKey(number);
    await stand.sendMessage({
      operationKey: key,
      messageNumber: 1,
      kind: 'receipt',
      receipt: { registeredAt: '2026-12-19T10:00:00.000Z' },
    });
    const parsedId = (await stand.operatorCard(number)).journal.flatMap((entry) =>
      entry.type === 'info' && entry.messageId !== null ? [entry.messageId] : [],
    )[0];
    expect(parsedId).toBeDefined();

    for (const id of [parsedId!, '999999999', 'abc', '0', '1'.repeat(30)]) {
      const response = await resolve(id, { comment: 'Проверено' });
      expect(response.status, id).toBe(404);
      expect(apiErrorSchema.parse(response.body)).toEqual({
        code: 'not_found',
        message: 'Неразобранное сообщение не найдено',
      });
    }
  });

  it('права и формат: без сессии — 401, инициатор — 403, разбор не в JSON — 415, неверный фильтр — 400', async () => {
    const marker = newMarker();
    await send(garbled(marker));
    const [message] = await marked(marker);
    const path = `/api/operator/unparsed-messages/${message!.id}/resolve`;

    const anonymousList = await http(stand.api.app).get('/api/operator/unparsed-messages');
    const anonymousResolve = await http(stand.api.app).post(path).send({ comment: 'Проверено' });
    const initiatorList = await http(stand.api.app)
      .get('/api/operator/unparsed-messages')
      .set('Cookie', stand.initiator);
    const initiatorResolve = await http(stand.api.app)
      .post(path)
      .set('Cookie', stand.initiator)
      .send({ comment: 'Проверено' });
    const notJson = await http(stand.api.app)
      .post(path)
      .set('Cookie', stand.operator)
      .set('Content-Type', 'text/plain')
      .send('comment=Проверено');

    expect(anonymousList.status).toBe(401);
    expect(anonymousResolve.status).toBe(401);
    expect(initiatorList.status).toBe(403);
    expect(initiatorResolve.status).toBe(403);
    expect(notJson.status).toBe(415);
    expect(await marked(marker, 'unresolved')).toEqual([message]);

    for (const query of ['?state=done', '?size=30', '?page=0']) {
      const response = await http(stand.api.app)
        .get(`/api/operator/unparsed-messages${query}`)
        .set('Cookie', stand.operator);
      expect(response.status, query).toBe(400);
      expect(apiErrorSchema.parse(response.body).code).toBe('validation_error');
    }
  });

  it('фильтры и страницы: «Все» — сумма «Не разобраны» и «Разобраны», страницы не теряют и не повторяют строк, новые первыми', async () => {
    const marker = newMarker();
    for (let n = 0; n < 27; n++) await send(garbled(`${marker} № ${n}`));
    const [first] = await marked(marker);
    expect((await resolve(first!.id, { comment: 'Проверено' })).status).toBe(200);

    const unresolved = await list();
    const resolved = await list('?state=resolved');
    const all = await list('?state=all');
    expect(unresolved.total).toBeGreaterThanOrEqual(26);
    expect(all.total).toBe(unresolved.total + resolved.total);
    expect(unresolved.items.every((item) => item.resolution === null)).toBe(true);
    expect(resolved.items.every((item) => item.resolution !== null)).toBe(true);
    expect({ page: all.page, size: all.size, count: all.items.length }).toEqual({
      page: 1,
      size: 25,
      count: 25,
    });

    // Страница за страницей — те же строки, что одним списком, и в том же порядке.
    const pages = [];
    for (let page = 1; page <= Math.ceil(all.total / 25); page++) {
      pages.push(...(await list(`?state=all&page=${page}`)).items);
    }
    const whole = await list('?state=all&size=100');
    expect(whole.total).toBeLessThanOrEqual(100);
    expect(pages.map((item) => item.id)).toEqual(whole.items.map((item) => item.id));
    const order = whole.items.map((item) => [Date.parse(item.receivedAt), Number(item.id)]);
    expect(order).toEqual([...order].sort(([at1, id1], [at2, id2]) => at2! - at1! || id2! - id1!));
    // Страница за последней — пустая, общее число то же.
    const beyond = await list(`?state=all&page=${Math.ceil(all.total / 25) + 1}`);
    expect({ total: beyond.total, items: beyond.items }).toEqual({ total: all.total, items: [] });
  });

  it('одно сообщение по идентификатору — переход из журнала обмена карточки: только оно, в своём фильтре; неверный идентификатор — 400', async () => {
    const marker = newMarker();
    await send(garbled(`${marker} первое`));
    await send(garbled(`${marker} второе`));
    const [second, first] = await marked(marker);

    const one = await list(`?state=all&message=${first!.id}`);
    expect({ total: one.total, ids: one.items.map((item) => item.id) }).toEqual({
      total: 1,
      ids: [first!.id],
    });
    // Фильтр разбора действует и здесь: неразобранного среди разобранных нет.
    expect((await list(`?state=resolved&message=${second!.id}`)).total).toBe(0);
    expect((await list(`?message=${second!.id}`)).items.map((item) => item.id)).toEqual([
      second!.id,
    ]);

    const response = await http(stand.api.app)
      .get('/api/operator/unparsed-messages?message=abc')
      .set('Cookie', stand.operator);
    expect(response.status).toBe(400);
  });
});
