import type { INestApplicationContext } from '@nestjs/common';
import {
  type AuditAction,
  type AuditActor,
  type AuditEntry,
  AUDIT_ACTIONS,
  apiErrorSchema,
  auditActorListSchema,
  auditListSchema,
  reconciliationRunSchema,
  sessionUserSchema,
  unparsedMessageListSchema,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorkerApp } from '../src/worker-app.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { testSettings } from './support/settings.js';
import {
  onAttempt,
  operationState,
  type StubExecutor,
  startStubExecutor,
} from './support/stub-executor.js';
import { UNTIL } from './support/wait.js';

/** Что записано о каждом виде действия в истории проверки. */
type Expected = Partial<Omit<AuditEntry, 'actor'>> & { actor: AuditActor | null };

/**
 * Уровень 2: журнал действий оператора (ADR-0014) — `GET /api/operator/audit` на настоящем
 * PostgreSQL. История собирается так, как её пишут люди и Система: инициатор создаёт задания,
 * фоновый процесс в процессе проверки обменивается с заглушкой исполнителя, исполнитель шлёт
 * сообщения, оператор действует через API. Затем фоновый процесс останавливается: журнал больше
 * не растёт, и фильтры сверяются с полным журналом.
 */
describe('Журнал действий', () => {
  let stub: StubExecutor;
  let stand: ExchangeStand;
  let worker: INestApplicationContext | null = null;
  let operator: AuditActor;
  let initiator: AuditActor;
  /** Что ожидать по каждому виду: проверка не скомпилируется, если вид без истории. */
  let expected: Record<AuditAction, Expected[]>;
  /** Весь журнал после истории, новые первыми. */
  let all: AuditEntry[];

  async function me(cookie: string): Promise<AuditActor> {
    const user = sessionUserSchema.parse(
      (await http(stand.api.app).get('/api/auth/me').set('Cookie', cookie)).body,
    );
    return { id: user.id, name: user.displayName, role: user.role };
  }

  function get(path: string, cookie: string | null = stand.operator) {
    const request = http(stand.api.app).get(path);
    return cookie === null ? request : request.set('Cookie', cookie);
  }

  /** Страница журнала по параметрам запроса. */
  async function auditPage(params: Record<string, string> = {}) {
    const response = await get(`/api/operator/audit?${new URLSearchParams(params).toString()}`);
    expect(response.status).toBe(200);
    return auditListSchema.parse(response.body);
  }

  /** Все записи по фильтру, страницами по 100. */
  async function entries(params: Record<string, string> = {}): Promise<AuditEntry[]> {
    const items: AuditEntry[] = [];
    for (let page = 1; ; page++) {
      const result = await auditPage({ ...params, size: '100', page: String(page) });
      items.push(...result.items);
      if (items.length >= result.total || result.items.length === 0) return items;
    }
  }

  /** Действие оператора над заданием через свой маршрут, с версией карточки как сейчас. */
  async function operatorAction(number: number, route: string, body: object = {}) {
    const { version } = await stand.operatorCard(number);
    const response = await http(stand.api.app)
      .post(`/api/operator/tasks/${number}/${route}`)
      .set('Cookie', stand.operator)
      .send({ version, ...body });
    expect(response.status, route).toBe(200);
  }

  beforeAll(async () => {
    stub = await startStubExecutor();
    stand = await startExchangeStand({ executorUrl: stub.url, workers: 0 });
    operator = await me(stand.operator);
    initiator = await me(stand.initiator);

    // Обмен: квитанция и запрос состояния по A, отказ по B — от Системы.
    const a = await stand.createTask();
    const b = await stand.createTask();
    const keyA = await stand.operationKey(a.number);
    const keyB = await stand.operationKey(b.number);
    stub.respond(
      keyB,
      onAttempt(() => ({
        status: 200,
        body: { outcome: 'rejected', operation: operationState(keyB, 'rejected') },
      })),
    );
    worker = await createWorkerApp(testSettings({ ...stand.workerEnv, LOG_LEVEL: 'error' }));
    await worker.init();
    await vi.waitFor(async () => {
      expect((await stand.card(b.number)).status).toBe('rejected');
      const queries = await entries({ kind: 'status_query' });
      expect(queries.some((entry) => entry.taskNumber === a.number)).toBe(true);
    }, UNTIL);
    await worker.close();
    worker = null;

    // Дальше журнал пишут только запросы проверки.
    await stand.sendMessage({
      operationKey: keyA,
      messageNumber: 2,
      kind: 'result',
      result: { paymentDocumentNumber: 'ПП-7001', executedAt: new Date().toISOString() },
    });
    // Второй итог по A противоречит первому: запись очереди, оператор отмечает её разобранной.
    await stand.sendMessage({
      operationKey: keyA,
      messageNumber: 3,
      kind: 'rejection',
      rejection: { code: 'payment_returned', message: 'Выплата возвращена банком получателя' },
    });
    const contradicted = await stand.operatorCard(a.number);
    const record = contradicted.queueRecords.find((open) => open.kind === 'contradiction');
    if (record === undefined) throw new Error('Противоречия нет');
    const recordComment = 'Уточнили у исполнителя: выплата прошла один раз';
    const recordResolved = await http(stand.api.app)
      .post(`/api/operator/queue-records/${record.id}/resolve`)
      .set('Cookie', stand.operator)
      .send({ version: contradicted.version, comment: recordComment });
    expect(recordResolved.status).toBe(200);

    const c = await stand.createTask({ replacesNumber: b.number });

    await stand.sendMessage({ note: 'Не по контракту' });
    const unparsed = unparsedMessageListSchema.parse(
      (await get('/api/operator/unparsed-messages')).body,
    ).items[0];
    if (unparsed === undefined) throw new Error('Неразобранного сообщения нет');
    const comment = 'Исполнитель прислал проверочное сообщение';
    const resolved = await http(stand.api.app)
      .post(`/api/operator/unparsed-messages/${unparsed.id}/resolve`)
      .set('Cookie', stand.operator)
      .send({ comment });
    expect(resolved.status).toBe(200);

    const d = await stand.createTask();
    await operatorAction(d.number, 'retry-now');
    // Запрос состояния оператора: исполнитель (заглушка) отвечает «принята».
    await operatorAction(d.number, 'query-state');

    const e = await stand.createTask();
    const reason = 'Выплачено другим путём';
    await operatorAction(e.number, 'consider-done', { reason });
    await operatorAction(e.number, 'resume');
    // Ещё задания: журнал занимает больше одной страницы.
    for (let n = 0; n < 10; n++) await stand.createTask();

    // Сверка за всё время: заглушка отдаёт пустой список операций.
    const started = await http(stand.api.app)
      .post('/api/operator/reconciliations')
      .set('Cookie', stand.operator)
      .send({ from: '2020-01-01T00:00:00Z', to: new Date(Date.now() + 60_000).toISOString() });
    expect(started.status).toBe(201);
    const run = reconciliationRunSchema.parse(started.body);

    expected = {
      retry_now: [{ actor: operator, object: 'task', taskNumber: d.number, reason: null }],
      closed: [
        {
          actor: operator,
          object: 'task',
          taskNumber: e.number,
          text: [`Оператор закрыл задание без подтверждения исполнителя. Причина: «${reason}»`],
          reason,
        },
      ],
      resumed: [{ actor: operator, object: 'task', taskNumber: e.number }],
      reconciliation: [
        {
          actor: operator,
          object: 'reconciliation_run',
          taskNumber: null,
          reconciliationRunId: run.id,
          text: ['Сверка запущена'],
        },
        {
          actor: operator,
          object: 'reconciliation_run',
          reconciliationRunId: run.id,
          text: [expect.stringMatching(/^Сверка завершена: совпадает \d+/) as string],
        },
      ],
      resolved: [
        {
          actor: operator,
          object: 'executor_message',
          taskNumber: null,
          messageId: unparsed.id,
          text: ['Сообщение исполнителя отмечено разобранным'],
          reason: comment,
        },
        {
          actor: operator,
          object: 'queue_record',
          taskNumber: a.number,
          queueRecordId: record.id,
          text: ['Противоречивые сведения отмечены разобранными'],
          reason: recordComment,
        },
      ],
      task_created: [
        { actor: initiator, object: 'task', taskNumber: a.number, text: ['Задание создано'] },
      ],
      replaced: [
        {
          actor: initiator,
          object: 'task',
          taskNumber: b.number,
          text: [`Заменено исправленным заданием № ${c.number}`],
        },
      ],
      attempt: [{ actor: null, object: 'task', taskNumber: a.number }],
      status_query: [
        { actor: null, object: 'task', taskNumber: a.number },
        {
          actor: operator,
          object: 'task',
          taskNumber: d.number,
          text: ['Запрос состояния: сведения получены — применено'],
        },
      ],
      message: [
        {
          actor: null,
          object: 'task',
          taskNumber: a.number,
          text: ['Сообщение № 2: результат — применено'],
        },
        {
          actor: null,
          object: 'executor_message',
          taskNumber: null,
          messageId: unparsed.id,
          text: ['Сообщение исполнителя: не разобрано'],
        },
      ],
      receipt: [{ actor: null, object: 'task', taskNumber: a.number }],
      result: [{ actor: null, object: 'task', taskNumber: a.number }],
      rejection: [{ actor: null, object: 'task', taskNumber: b.number }],
    };
    all = await entries();
  });

  afterAll(async () => {
    await worker?.close();
    await stand?.close();
    await stub?.close();
  });

  it('каждый вид действия пишет запись: автор или Система, объект, задание, суть, причина', async () => {
    for (const kind of AUDIT_ACTIONS) {
      const found = await entries({ kind });

      expect(found.length, kind).toBeGreaterThan(0);
      expect(found.every((entry) => entry.kind === kind)).toBe(true);
      for (const entry of expected[kind]) {
        expect(found, kind).toContainEqual(expect.objectContaining(entry));
      }
    }
  });

  it('новые записи сверху; страницы — части одного порядка, общее число — по всему журналу', async () => {
    const newerFirst = all.every((entry, index) => {
      const next = all[index + 1];
      if (next === undefined) return true;
      const at = Date.parse(entry.at) - Date.parse(next.at);
      return at > 0 || (at === 0 && BigInt(entry.id) > BigInt(next.id));
    });
    expect(newerFirst).toBe(true);
    expect(all.length).toBeGreaterThan(25);

    const second = await auditPage({ page: '2', size: '25' });

    expect(second.total).toBe(all.length);
    expect(second.items).toEqual(all.slice(25, 50));
  });

  it('фильтры по автору, виду действия и периоду дают ровно подходящие записи', async () => {
    const at = (entry: AuditEntry | undefined) => entry?.at ?? '';
    // Период из середины журнала: `from` включительно, `to` не включая.
    const from = at(all[Math.floor((all.length * 2) / 3)]);
    const to = at(all[Math.floor(all.length / 3)]);
    expect(Date.parse(from)).toBeLessThan(Date.parse(to));
    const inPeriod = (entry: AuditEntry) =>
      Date.parse(entry.at) >= Date.parse(from) && Date.parse(entry.at) < Date.parse(to);

    const cases: Array<[Record<string, string>, (entry: AuditEntry) => boolean]> = [
      [{ actor: 'system' }, (entry) => entry.actor === null],
      [{ actor: 'operators' }, (entry) => entry.actor?.role === 'operator'],
      [{ actor: 'initiators' }, (entry) => entry.actor?.role === 'initiator'],
      [{ actor: String(operator.id) }, (entry) => entry.actor?.id === operator.id],
      [
        { kind: 'retry_now,resolved' },
        (entry) => entry.kind === 'retry_now' || entry.kind === 'resolved',
      ],
      [{ from, to }, inPeriod],
      [
        { actor: 'system', kind: 'attempt,status_query', to },
        (entry) =>
          entry.actor === null &&
          (entry.kind === 'attempt' || entry.kind === 'status_query') &&
          Date.parse(entry.at) < Date.parse(to),
      ],
    ];
    for (const [params, matches] of cases) {
      const expectedEntries = all.filter(matches);
      expect(expectedEntries.length, JSON.stringify(params)).toBeGreaterThan(0);

      expect(await entries(params), JSON.stringify(params)).toEqual(expectedEntries);
    }
  });

  it('авторы для фильтра: операторы, затем инициаторы, по имени', async () => {
    const response = await get('/api/operator/audit/actors');

    expect(response.status).toBe(200);
    expect(
      auditActorListSchema.parse(response.body).items.map(({ name, role }) => [name, role]),
    ).toEqual([
      ['Олег Миронов', 'operator'],
      ['Татьяна Белова', 'operator'],
      ['Анна Соколова', 'initiator'],
      ['Игорь Лебедев', 'initiator'],
      ['Марина Ковалёва', 'initiator'],
    ]);
  });

  it('неверные параметры — 400 с полем и объяснением', async () => {
    const cases: Array<[string, string, string]> = [
      ['actor=robot', 'actor', 'Автор: system, operators, initiators или номер учётной записи'],
      ['actor=0', 'actor', 'Автор: system, operators, initiators или номер учётной записи'],
      ['kind=retry_now,robot', 'kind', 'Вид действия: один или несколько из'],
      [
        'from=2026-12-19T10:00:00Z&to=2026-12-19T09:00:00Z',
        'to',
        'Конец периода должен быть позже начала',
      ],
      ['size=7', 'size', 'Строк на странице: 25, 50 или 100'],
    ];
    for (const [query, path, message] of cases) {
      const response = await get(`/api/operator/audit?${query}`);

      expect(response.status, query).toBe(400);
      const error = apiErrorSchema.parse(response.body);
      expect(error.code).toBe('validation_error');
      expect(error.details).toMatchObject({
        issues: [{ path: [path], message: expect.stringContaining(message) as unknown }],
      });
    }
  });

  it('журнал и авторы — только оператору: инициатор — 403, без сессии — 401', async () => {
    for (const path of ['/api/operator/audit', '/api/operator/audit/actors']) {
      expect((await get(path, stand.initiator)).status, path).toBe(403);
      expect((await get(path, null)).status, path).toBe(401);
    }
  });

  it('записи журнала нельзя изменить или удалить: ни одного вида, журнал после попыток тот же', async () => {
    // Журнал напрямую в БД — только чтобы попытаться изменить его в обход приложения.
    for (const kind of AUDIT_ACTIONS) {
      await expect(
        stand.db
          .updateTable('audit_log')
          .set({ summary: 'Исправлено задним числом', reason: null })
          .where('action', '=', kind)
          .execute(),
        kind,
      ).rejects.toThrow('Журнал действий только дополняется: UPDATE запрещено');
      await expect(
        stand.db.deleteFrom('audit_log').where('action', '=', kind).execute(),
        kind,
      ).rejects.toThrow('Журнал действий только дополняется: DELETE запрещено');
    }

    expect(await entries()).toEqual(all);
  });
});
