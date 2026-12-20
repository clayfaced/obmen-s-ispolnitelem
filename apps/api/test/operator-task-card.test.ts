import type { INestApplicationContext } from '@nestjs/common';
import { apiErrorSchema, type JournalEntry, operatorTaskCardSchema } from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createWorkerApp } from '../src/worker-app.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { testSettings } from './support/settings.js';
import {
  operationState,
  receipt,
  type StubExecutor,
  startStubExecutor,
} from './support/stub-executor.js';
import { UNTIL } from './support/wait.js';

/** Запись журнала обмена одной строкой: по ней видна хронология. */
function brief(entry: JournalEntry): string {
  switch (entry.type) {
    case 'attempt':
      return `попытка ${entry.attemptNumber}: ${entry.outcome}`;
    case 'status_query':
      return `запрос состояния: ${entry.outcome}`;
    case 'info':
      return `сведения ${entry.kind} (${entry.source}): ${entry.verdict}`;
    case 'message':
      return `сообщение: ${entry.parseResult}`;
    case 'action':
      return `${entry.actor?.name ?? 'Система'}: ${entry.action}`;
  }
}

/**
 * Уровень 2: карточка задания для оператора. Задания создаёт инициатор через API, обмен ведёт
 * фоновый процесс в процессе проверки, исполнитель — заглушка с заданными ответами.
 */
describe('Карточка задания оператора', () => {
  let stub: StubExecutor;
  let stand: ExchangeStand;
  let operator: string;
  let worker: INestApplicationContext | null = null;

  beforeAll(async () => {
    stub = await startStubExecutor();
    stand = await startExchangeStand({ executorUrl: stub.url, workers: 0 });
    operator = await signIn(stand.api.app, DEMO_LOGINS.operator);
  });

  afterEach(async () => {
    await worker?.close();
    worker = null;
  });

  afterAll(async () => {
    await stand?.close();
    await stub?.close();
  });

  function get(number: number | string, cookie = operator) {
    return http(stand.api.app).get(`/api/operator/tasks/${number}`).set('Cookie', cookie);
  }

  async function card(number: number) {
    const response = await get(number);
    expect(response.status).toBe(200);
    return operatorTaskCardSchema.parse(response.body);
  }

  it('новое задание: содержание, статус и техническое состояние, срок попытки, действия от ядра, создание в журнале', async () => {
    const created = await stand.createTask({ purpose: 'Оплата по счёту № 7' });

    const task = await card(created.number);

    expect(task).toMatchObject({
      number: created.number,
      operationKey: await stand.operationKey(created.number),
      version: 1,
      createdAt: created.createdAt,
      updatedAt: created.createdAt,
      initiator: { name: 'Анна Соколова' },
      recipient: created.recipient,
      amountKopecks: created.amountKopecks,
      purpose: 'Оплата по счёту № 7',
      separateTask: false,
      replacesNumber: null,
      replacedByNumber: null,
      status: 'sending',
      statusLabel: 'Передаётся',
      techState: 'awaiting_attempt',
      techStateLabel: 'Ждёт попытки',
      techStateSince: created.createdAt,
      nextAction: { kind: 'attempt', at: created.createdAt },
      exchangeInProgress: false,
      failingSince: null,
      notFoundFinalAt: null,
      receiptAt: null,
      infoSource: null,
      result: null,
      rejection: null,
      closure: null,
      queueRecords: [],
    });
    expect(task.actions).toEqual([
      { action: 'retry_now', label: 'Повторить сейчас', available: true, reason: null },
      { action: 'query_state', label: 'Запросить состояние', available: true, reason: null },
      { action: 'consider_done', label: 'Считать выполненным', available: true, reason: null },
      {
        action: 'resume',
        label: 'Возобновить доставку',
        available: false,
        reason: 'Возобновить можно только задание в статусе «Закрыто без подтверждения».',
      },
      {
        action: 'resolve',
        label: 'Отметить разобранным',
        available: false,
        reason: expect.stringMatching(/^Отмечать нечего/) as unknown,
      },
    ]);
    expect(task.journal).toEqual([
      {
        type: 'action',
        at: created.createdAt,
        id: expect.any(String) as unknown,
        action: 'task_created',
        actor: { id: expect.any(Number) as unknown, name: 'Анна Соколова' },
        text: ['Задание создано'],
        reason: null,
        reconciliationRun: null,
      },
    ]);
  });

  it('журнал обмена — одна хронология: попытки с исходом, ответ как пришёл, сведения с вердиктом и исходным видом, запросы состояния, записи Системы', async () => {
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);
    stub.respond(key, (request) => {
      if (request.kind === 'attempt') {
        if (request.n === 1) return { status: 503 };
        if (request.n === 2) return { status: 200, body: 'не JSON' };
        return receipt(key);
      }
      // Первый запрос повторяет квитанцию, второй приносит результат.
      return { status: 200, body: operationState(key, request.n === 1 ? 'accepted' : 'executed') };
    });

    worker = await createWorkerApp(testSettings({ ...stand.workerEnv, LOG_LEVEL: 'error' }));
    await worker.init();
    await vi.waitFor(async () => expect((await card(created.number)).status).toBe('done'), UNTIL);

    const task = await card(created.number);
    expect(task.journal.map(brief)).toEqual([
      'Анна Соколова: task_created',
      'попытка 1: temporary_failure',
      'попытка 2: unparsed',
      'попытка 3: receipt',
      'сведения receipt (attempt): applied',
      'Система: receipt',
      'запрос состояния: info_received',
      'сведения receipt (status_query): duplicate',
      'запрос состояния: info_received',
      'сведения result (status_query): applied',
      'Система: result',
    ]);
    const times = task.journal.map((entry) => Date.parse(entry.at));
    expect(times).toEqual([...times].sort((a, b) => a - b));

    const [, first, second, third, receiptInfo, , , duplicate, query, result, resultAction] =
      task.journal;
    expect(first).toMatchObject({
      type: 'attempt',
      attemptNumber: 1,
      trigger: 'system',
      triggerLabel: 'Система',
      outcome: 'temporary_failure',
      outcomeLabel: 'временный сбой',
      failureDetail: expect.stringContaining('503') as unknown,
      unparsedResponse: null,
    });
    if (first?.type !== 'attempt') throw new Error('Нет первой попытки');
    // Срок действия попытки на стенде — 60 с от захвата.
    expect(Date.parse(first.expiresAt) - Date.parse(first.at)).toBe(60_000);
    expect(first.outcomeAt).not.toBeNull();
    expect(second).toMatchObject({
      type: 'attempt',
      outcome: 'unparsed',
      outcomeLabel: 'ответ не разобран',
      unparsedResponse: { messageId: expect.any(String) as unknown, body: 'не JSON' },
    });
    expect(receiptInfo).toMatchObject({
      type: 'info',
      source: 'attempt',
      sourceLabel: 'ответ на попытку',
      attemptId: third?.type === 'attempt' ? third.id : 'нет',
      seq: 1,
      kind: 'receipt',
      kindLabel: 'квитанция',
      verdict: 'applied',
      verdictLabel: 'применено',
      raw: { operationKey: key, state: 'accepted', lastMessageNumber: 1 },
    });
    expect(duplicate).toMatchObject({ verdict: 'duplicate', verdictLabel: 'повтор' });
    expect(query).toMatchObject({
      type: 'status_query',
      initiatedBy: 'system',
      actor: null,
      outcomeLabel: 'сведения получены',
    });
    expect(result).toMatchObject({
      type: 'info',
      statusQueryId: query?.id,
      kind: 'result',
      result: { paymentDocument: 'ПП-000123' },
      raw: { state: 'executed' },
    });
    expect(resultAction).toMatchObject({ type: 'action', actor: null });

    expect(task).toMatchObject({
      status: 'done',
      techState: 'result_received',
      techStateLabel: 'Результат получен',
      nextAction: null,
      exchangeInProgress: false,
      failingSince: null,
      infoSource: 'status_query',
      infoSourceLabel: 'запрос состояния',
      result: { paymentDocument: 'ПП-000123' },
    });
    expect(task.receiptAt).not.toBeNull();
    expect(task.actions.find((action) => action.action === 'retry_now')).toEqual({
      action: 'retry_now',
      label: 'Повторить сейчас',
      available: false,
      reason: 'Результат уже получен — отправлять нечего.',
    });
  });

  it('закрытое задание: кто закрыл и почему, открытые записи очереди без разобранных, сообщение, которое не удалось разобрать', async () => {
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);
    const mironov = await stand.db
      .selectFrom('users')
      .select('id')
      .where('login', '=', DEMO_LOGINS.operator)
      .executeTakeFirstOrThrow();
    const closedAt = new Date();
    await stand.db
      .updateTable('tasks')
      .set({
        closed: true,
        ever_closed: true,
        closed_at: closedAt,
        closed_by: mironov.id,
        close_reason: 'Выплачено другим путём',
        next_action_at: null,
      })
      .where('number', '=', created.number)
      .execute();
    const [open] = await stand.db
      .insertInto('queue_records')
      .values([
        {
          kind: 'after_close',
          task_number: created.number,
          operation_key: key,
          critical: true,
          summary: 'Возможна двойная выплата · документ ПД-7',
          description: 'Исполнитель сообщил результат после закрытия',
        },
        {
          kind: 'contradiction',
          task_number: created.number,
          operation_key: key,
          summary: 'Уже разобрано',
          description: 'Уже разобрано',
          resolved_at: new Date(),
          resolved_by: mironov.id,
          resolution_comment: 'Проверено',
        },
      ])
      .returning('id')
      .execute();
    await stand.db
      .insertInto('executor_messages')
      .values({
        source: 'message',
        body: `{"operationKey":"${key}","state":`,
        operation_key: key,
        task_number: created.number,
        parse_result: 'unparsed',
      })
      .execute();

    const task = await card(created.number);

    expect(task).toMatchObject({
      status: 'closed',
      techState: 'closed_without_receipt',
      closure: {
        closedAt: closedAt.toISOString(),
        reason: 'Выплачено другим путём',
        closedBy: { id: mironov.id, name: 'Олег Миронов' },
      },
      nextAction: null,
    });
    expect(task.queueRecords).toEqual([
      {
        id: open?.id,
        kind: 'after_close',
        kindLabel: 'Сведения после закрытия',
        critical: true,
        summary: 'Возможна двойная выплата · документ ПД-7',
        description: 'Исполнитель сообщил результат после закрытия',
        createdAt: expect.any(String) as unknown,
        reconciliationRun: null,
      },
    ]);
    const available = task.actions.filter((action) => action.available).map((a) => a.action);
    expect(available).toEqual(['query_state', 'resume', 'resolve']);
    expect(task.journal.at(-1)).toMatchObject({
      type: 'message',
      parseResult: 'unparsed',
      parseResultLabel: 'не разобрано',
      body: `{"operationKey":"${key}","state":`,
      resolution: null,
    });
  });

  it('входящее сообщение — одна строка журнала: разобранное — строкой сведений, неразобранное — строкой сообщения', async () => {
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);
    const send = (body: string) =>
      http(stand.api.app)
        .post('/api/executor/messages')
        .set('Content-Type', 'application/json')
        .set('Authorization', 'Bearer test-executor-token')
        .send(body);

    const receiptMessage = JSON.stringify({
      operationKey: key,
      messageNumber: 1,
      kind: 'receipt',
      receipt: { registeredAt: new Date().toISOString() },
    });
    expect((await send(receiptMessage)).status).toBe(204);
    expect((await send(`{"operationKey":"${key}","kind":`)).status).toBe(204);

    const task = await card(created.number);

    expect(task.journal.map(brief)).toEqual([
      'Анна Соколова: task_created',
      'сведения receipt (message): applied',
      'Система: receipt',
      'сообщение: unparsed',
    ]);
  });

  it('несуществующее задание и не номер — 404 not_found', async () => {
    for (const number of ['999999', 'abc', '0', '99999999999']) {
      const response = await get(number);
      expect(response.status).toBe(404);
      expect(apiErrorSchema.parse(response.body)).toEqual({
        code: 'not_found',
        message: 'Задание не найдено',
      });
    }
  });
});
