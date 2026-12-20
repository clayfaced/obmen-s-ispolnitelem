import { unparsedMessageListSchema } from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import {
  operationState,
  receipt,
  type StubExecutor,
  type StubHandler,
  onAttempt,
  startStubExecutor,
} from './support/stub-executor.js';
import { sleepUntil, UNTIL } from './support/wait.js';

/** Пауза автоповтора на стенде, с. */
const RETRY_PAUSE_SECONDS = 1;

/**
 * Уровень 2: как приложение разбирает ответы исполнителя, которых настоящий эмулятор не даёт.
 * Исполнитель — заглушка по контракту, фоновый процесс — отдельный процесс ОС, итог виден
 * в карточке инициатора и в журнале обмена.
 */
describe('Ответы исполнителя вне обычного пути', () => {
  let stub: StubExecutor;
  let stand: ExchangeStand;

  beforeAll(async () => {
    stub = await startStubExecutor();
    stand = await startExchangeStand({
      executorUrl: stub.url,
      workers: 1,
      // Таймаут с запасом: заглушка живёт в процессе проверки и на занятой машине отвечает
      // не мгновенно, а «нет ответа» должно получаться только там, где заглушка молчит.
      env: {
        EXECUTOR_TIMEOUT_MS: '5000',
        RETRY_PAUSE_MIN_SECONDS: String(RETRY_PAUSE_SECONDS),
        RETRY_PAUSE_MAX_SECONDS: String(RETRY_PAUSE_SECONDS),
      },
    });
  });

  afterAll(async () => {
    await stand?.close();
    await stub?.close();
  });

  /**
   * Новое задание и его ключ операции. Ответ заглушки задаётся до создания: фоновый процесс
   * берёт задание сразу и под нагрузкой отправляет попытку раньше, чем проверка узнает ключ.
   */
  async function newTask(handler: StubHandler) {
    stub.respondToNew(handler);
    try {
      const card = await stand.createTask();
      const key = await stand.operationKey(card.number);
      stub.respond(key, handler);
      return { number: card.number, key };
    } finally {
      stub.respondToNew(null);
    }
  }

  /** Журнал обмена задания из карточки оператора. */
  async function journal(taskNumber: number) {
    return (await stand.operatorCard(taskNumber)).journal;
  }

  async function attemptEntries(taskNumber: number) {
    return (await journal(taskNumber)).flatMap((entry) =>
      entry.type === 'attempt' ? [entry] : [],
    );
  }

  async function attempts(taskNumber: number) {
    return (await attemptEntries(taskNumber)).map((entry) => ({
      attempt_number: entry.attemptNumber,
      outcome: entry.outcome,
      failure_detail: entry.failureDetail,
    }));
  }

  /** Неразобранное по заданию — с экрана «Неразобранные сообщения». */
  async function unparsedOf(taskNumber: number) {
    const response = await http(stand.api.app)
      .get('/api/operator/unparsed-messages?state=all&size=100')
      .set('Cookie', stand.operator);
    return unparsedMessageListSchema
      .parse(response.body)
      .items.filter((item) => item.taskNumber === taskNumber)
      .map((item) => ({
        id: item.id,
        source: item.source,
        sourceLabel: item.sourceLabel,
        body: item.body,
        operationKey: item.operationKey,
      }));
  }

  async function waitForStatus(taskNumber: number, status: string) {
    return vi.waitFor(async () => {
      const card = await stand.card(taskNumber);
      expect(card.status).toBe(status);
      return card;
    }, UNTIL);
  }

  it('прочий 4xx — временный сбой: следующая попытка идёт сама, в логе запись уровня error', async () => {
    const task = await newTask(
      onAttempt((request) =>
        request.n === 1
          ? { status: 401, body: { error: 'unauthorized', message: 'Нет токена или он неверный' } }
          : receipt(request.operationKey),
      ),
    );

    await waitForStatus(task.number, 'accepted');

    expect(await attempts(task.number)).toEqual([
      {
        attempt_number: 1,
        outcome: 'temporary_failure',
        failure_detail: 'Ответ 401: unauthorized — Нет токена или он неверный',
      },
      { attempt_number: 2, outcome: 'receipt', failure_detail: null },
    ]);
    const errors = stand.workers[0]!.logs().filter(
      (record) => record.level === 'error' && record.taskNumber === task.number,
    );
    expect(errors).toEqual([
      expect.objectContaining({
        operationKey: task.key,
        attemptNumber: 1,
        outcome: 'temporary_failure',
        httpStatus: 401,
      }),
    ]);
    expect(errors[0]?.attemptId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each([
    ['тело не JSON', 'Сервис временно перегружен'],
    [
      'квитанция по другому ключу операции',
      JSON.stringify({
        outcome: 'receipt',
        operation: operationState('0190a000-0000-7000-8000-000000000001', 'accepted'),
      }),
    ],
    [
      '«исполнена» без результата',
      (key: string) =>
        JSON.stringify({
          outcome: 'receipt',
          operation: operationState(key, 'executed', { result: null }),
        }),
    ],
  ])(
    'ответ 2xx, который не разобран (%s), уходит в неразобранные, задание повторяется как при временном сбое',
    async (_case, body) => {
      // Тело собирается один раз: в нём время регистрации.
      let raw: string | undefined;
      const task = await newTask(
        onAttempt((request) => {
          raw ??= typeof body === 'function' ? body(request.operationKey) : body;
          return request.n === 1 ? { status: 200, body: raw } : receipt(request.operationKey);
        }),
      );

      await waitForStatus(task.number, 'accepted');

      // На экране «Неразобранные сообщения» — со ссылкой на задание.
      const unparsed = await unparsedOf(task.number);
      expect(unparsed).toEqual([
        {
          id: expect.any(String) as unknown,
          source: 'attempt_response',
          sourceLabel: 'Ответ на попытку',
          body: raw,
          operationKey: task.key,
        },
      ]);
      // И в строке своей попытки — как пришёл, со ссылкой на это сообщение.
      expect(
        (await attemptEntries(task.number)).map((attempt) => [
          attempt.outcome,
          attempt.unparsedResponse,
        ]),
      ).toEqual([
        ['unparsed', { messageId: unparsed[0]?.id, body: raw }],
        ['receipt', null],
      ]);
    },
  );

  it('нет ответа дольше таймаута — временный сбой', async () => {
    const task = await newTask(
      onAttempt((request) => (request.n === 1 ? 'hang' : receipt(request.operationKey))),
    );

    await waitForStatus(task.number, 'accepted');

    expect(await attempts(task.number)).toEqual([
      { attempt_number: 1, outcome: 'temporary_failure', failure_detail: 'Нет ответа за 5 с' },
      { attempt_number: 2, outcome: 'receipt', failure_detail: null },
    ]);
  });

  it('ошибка формата останавливает автоповторы до ручного повтора', async () => {
    const task = await newTask(
      onAttempt(() => ({
        status: 400,
        body: {
          error: 'format_error',
          message: 'Запрос не разобран: payout.purpose: слишком длинное',
        },
      })),
    );

    const card = await vi.waitFor(async () => {
      const current = await stand.card(task.number);
      expect(current.text).toEqual(['Задержка, оператор разбирается.']);
      return current;
    }, UNTIL);
    expect(card.status).toBe('sending');

    // Барьер вместо паузы наугад. Автоповтор, если бы он был, наступил бы через паузу после
    // ошибки формата. Контрольное задание создаётся позже этого срока, а фоновый процесс берёт
    // задания по возрастанию срока: когда контрольное принято, повтор уже был бы взят и записан.
    const [failed] = await attemptEntries(task.number);
    await sleepUntil(Date.parse(failed!.outcomeAt!) + RETRY_PAUSE_SECONDS * 1_000 + 100);
    const control = await newTask(onAttempt((request) => receipt(request.operationKey)));
    await waitForStatus(control.number, 'accepted');

    expect(await attempts(task.number)).toEqual([
      {
        attempt_number: 1,
        outcome: 'format_error',
        failure_detail: 'Запрос не разобран: payout.purpose: слишком длинное',
      },
    ]);
  });

  it('ответ на запрос состояния, который не разобран, уходит в неразобранные; следующий запрос приносит результат', async () => {
    const task = await newTask((request) => {
      if (request.kind === 'attempt') return receipt(request.operationKey);
      return request.n === 1
        ? { status: 200, body: '{"state":' }
        : { status: 200, body: operationState(request.operationKey, 'executed') };
    });

    const done = await waitForStatus(task.number, 'done');

    expect(done.result?.paymentDocument).toBe('ПП-000123');
    // На экране «Неразобранные сообщения» — со ссылкой на задание.
    const unparsed = await unparsedOf(task.number);
    expect(unparsed).toEqual([
      {
        id: expect.any(String) as unknown,
        source: 'status_query_response',
        sourceLabel: 'Ответ на запрос состояния',
        body: '{"state":',
        operationKey: task.key,
      },
    ]);
    // И в строке своего запроса состояния — как пришёл, со ссылкой на это сообщение.
    const queries = (await journal(task.number)).flatMap((entry) =>
      entry.type === 'status_query'
        ? [
            {
              initiatedBy: entry.initiatedBy,
              outcome: entry.outcome,
              unparsed: entry.unparsedResponse,
            },
          ]
        : [],
    );
    expect(queries).toEqual([
      {
        initiatedBy: 'system',
        outcome: 'unparsed',
        unparsed: { messageId: unparsed[0]?.id, body: '{"state":' },
      },
      { initiatedBy: 'system', outcome: 'info_received', unparsed: null },
    ]);
  });
});
