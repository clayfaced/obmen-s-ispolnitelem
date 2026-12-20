import type { INestApplicationContext } from '@nestjs/common';
import { operatorTaskCardSchema } from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyOperatorAction, type OperatorAction } from '../src/rules/index.js';
import { TASK_RULES_COLUMNS, taskRulesFromRow } from '../src/tasks/task-row.js';
import { writeDecision } from '../src/tasks/write-decision.js';
import { createWorkerApp } from '../src/worker-app.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { testSettings } from './support/settings.js';
import {
  onAttempt,
  receipt,
  type StubExecutor,
  startStubExecutor,
} from './support/stub-executor.js';
import { UNTIL } from './support/wait.js';

/** Пауза автоповтора на стенде, с. */
const RETRY_PAUSE_SECONDS = 30;

/**
 * Уровень 2: что происходит, пока обмен в пути. Шаг 3 перечитывает задание под блокировкой
 * и решает по его текущему состоянию; остановка процесса дожидается начатых обменов.
 * Фоновый процесс запущен в процессе проверки, исполнитель — заглушка, которая держит ответ,
 * пока проверка не откроет ворота: обмен в пути столько, сколько нужно проверке.
 */
describe('Пока обмен в пути', () => {
  let stub: StubExecutor;
  let stand: ExchangeStand;
  let worker: INestApplicationContext | null = null;

  beforeAll(async () => {
    stub = await startStubExecutor();
    stand = await startExchangeStand({
      executorUrl: stub.url,
      workers: 0,
      // Пауза автоповтора длинная: попытка «сейчас» отличается от попытки по паузе.
      // Аренда и таймаут длинные: обмен в пути не истекает, пока проверка держит ответ.
      // Короткая аренда — только у процесса, которого убивают посреди попытки.
      env: {
        RETRY_PAUSE_MIN_SECONDS: String(RETRY_PAUSE_SECONDS),
        RETRY_PAUSE_MAX_SECONDS: String(RETRY_PAUSE_SECONDS),
        EXECUTOR_TIMEOUT_MS: '30000',
        LEASE_SECONDS: '60',
      },
    });
  });

  afterEach(async () => {
    await worker?.close();
    worker = null;
  });

  afterAll(async () => {
    await stand?.close();
    await stub?.close();
  });

  async function startWorker(): Promise<INestApplicationContext> {
    const app = await createWorkerApp(testSettings({ ...stand.workerEnv, LOG_LEVEL: 'warn' }));
    await app.init();
    return app;
  }

  async function newTask() {
    const card = await stand.createTask();
    return { number: card.number, key: await stand.operationKey(card.number) };
  }

  /**
   * «Считать выполненным» так, как его применит модуль действий: под блокировкой, по правилам
   * ядра. Маршрута ещё нет (тикет 18); «Повторить сейчас» проверка шлёт через API.
   */
  async function operatorAction(taskNumber: number, action: OperatorAction) {
    const now = new Date();
    await stand.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('tasks')
        .select([...TASK_RULES_COLUMNS, 'number', 'operation_key', 'version'])
        .where('number', '=', taskNumber)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const result = applyOperatorAction(taskRulesFromRow(row), action, {
        now,
        thresholds: testSettings(stand.workerEnv).thresholds,
        hasOpenQueueRecords: false,
      });
      if (!result.ok) throw new Error(result.reason);
      await writeDecision(
        trx,
        { number: row.number, operationKey: row.operation_key, version: row.version },
        result.decision,
        { now, actorId: null },
      );
    });
  }

  /** Попытки задания из журнала обмена карточки оператора. */
  async function attempts(taskNumber: number) {
    return (await stand.operatorCard(taskNumber)).journal.flatMap((entry) =>
      entry.type === 'attempt'
        ? [{ attempt_number: entry.attemptNumber, trigger: entry.trigger, outcome: entry.outcome }]
        : [],
    );
  }

  it('оператор закрыл задание, пока попытка в пути: сбой не планирует новую попытку, дальше идут запросы состояния', async () => {
    const task = await newTask();
    const gate = Promise.withResolvers<void>();
    stub.respond(task.key, (request) =>
      request.kind === 'attempt'
        ? { status: 503, until: gate.promise }
        : { status: 404, body: { error: 'operation_not_found', message: 'Такой операции нет' } },
    );
    worker = await startWorker();
    await vi.waitFor(() => expect(stub.received(task.key, 'attempt')).toHaveLength(1), UNTIL);

    await operatorAction(task.number, { kind: 'consider_done', reason: 'Выплачено другим путём' });
    gate.resolve();

    await vi.waitFor(
      () => expect(stub.received(task.key, 'status_query')).not.toHaveLength(0),
      UNTIL,
    );
    expect(stub.received(task.key, 'attempt')).toHaveLength(1);
    expect(await attempts(task.number)).toEqual([
      { attempt_number: 1, trigger: 'system', outcome: 'temporary_failure' },
    ]);
    expect((await stand.card(task.number)).status).toBe('closed');
  });

  it('оператор закрыл задание, пока попытка в пути, а исполнитель её принял: квитанция применена, задание в очереди как «Сведения после закрытия»', async () => {
    const task = await newTask();
    const gate = Promise.withResolvers<void>();
    stub.respond(
      task.key,
      onAttempt(() => receipt(task.key, gate.promise)),
    );
    worker = await startWorker();
    await vi.waitFor(() => expect(stub.received(task.key, 'attempt')).toHaveLength(1), UNTIL);

    await operatorAction(task.number, { kind: 'consider_done', reason: 'Выплачено другим путём' });
    gate.resolve();

    await vi.waitFor(
      async () =>
        expect(await attempts(task.number)).toEqual([
          { attempt_number: 1, trigger: 'system', outcome: 'receipt' },
        ]),
      UNTIL,
    );
    expect((await stand.card(task.number)).timeline.map((entry) => entry.text)).toContainEqual([
      'Исполнитель принял задание уже после закрытия. Результата пока нет',
    ]);
    const card = await stand.operatorCard(task.number);
    expect(card.status).toBe('closed');
    expect(card.queueRecords.map((record) => record.kind)).toEqual(['after_close']);
  });

  it('оператор нажал «Повторить сейчас», пока попытка в пути: после сбоя следующая попытка идёт сразу, а не через паузу', async () => {
    const task = await newTask();
    const gate = Promise.withResolvers<void>();
    stub.respond(
      task.key,
      onAttempt((request) =>
        request.n === 1 ? { status: 503, until: gate.promise } : receipt(task.key),
      ),
    );
    worker = await startWorker();
    await vi.waitFor(() => expect(stub.received(task.key, 'attempt')).toHaveLength(1), UNTIL);

    const { version } = await stand.operatorCard(task.number);
    const response = await http(stand.api.app)
      .post(`/api/operator/tasks/${task.number}/retry-now`)
      .set('Cookie', stand.operator)
      .send({ version });
    expect(response.status).toBe(200);
    // Вторая попытка не запускается, пока первая в пути: оператор видит, когда уйдёт следующая.
    const retried = operatorTaskCardSchema.parse(response.body);
    expect(retried.exchangeInProgress).toBe(true);
    expect(retried.journal.at(-1)).toMatchObject({
      action: 'retry_now',
      text: ['Повторить сейчас — попытка уйдёт после исхода текущей'],
    });
    gate.resolve();

    await vi.waitFor(
      async () => expect((await stand.card(task.number)).status).toBe('accepted'),
      UNTIL,
    );
    expect(await attempts(task.number)).toEqual([
      { attempt_number: 1, trigger: 'system', outcome: 'temporary_failure' },
      { attempt_number: 2, trigger: 'retry_now', outcome: 'receipt' },
    ]);
    // Вторая попытка начата раньше, чем истекла бы пауза автоповтора после сбоя первой.
    const [failed, next] = (await stand.operatorCard(task.number)).journal.flatMap((entry) =>
      entry.type === 'attempt' ? [entry] : [],
    );
    expect(Date.parse(next!.at)).toBeLessThan(
      Date.parse(failed!.outcomeAt!) + RETRY_PAUSE_SECONDS * 1_000,
    );
  });

  it('процесс убит посреди попытки: после аренды другой процесс повторяет её с новым идентификатором, брошенная получает «исход неизвестен»', async () => {
    const task = await newTask();
    stub.respond(
      task.key,
      onAttempt((request) => (request.n === 1 ? 'hang' : receipt(task.key))),
    );
    // Аренда убиваемого процесса короткая: замена подхватит попытку через секунды. Процесс убит
    // раньше, чем она истечёт: иначе он сам взял бы своё задание снова.
    const doomed = await stand.startWorker({ LEASE_SECONDS: '8' });
    await vi.waitFor(() => expect(stub.received(task.key, 'attempt')).toHaveLength(1), {
      ...UNTIL,
      interval: 20,
    });

    doomed.kill('SIGKILL');
    await doomed.exited;
    worker = await startWorker();

    await vi.waitFor(
      async () => expect((await stand.card(task.number)).status).toBe('accepted'),
      UNTIL,
    );
    expect(await attempts(task.number)).toEqual([
      { attempt_number: 1, trigger: 'system', outcome: 'unknown' },
      { attempt_number: 2, trigger: 'system', outcome: 'receipt' },
    ]);
    const sent = stub
      .received(task.key, 'attempt')
      .map((request) => request.body as { attemptId: string });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.attemptId).not.toBe(sent[1]?.attemptId);
  });

  it('процесс убит посреди попытки, а итог пришёл сообщением раньше нового захвата: брошенная попытка всё равно получает «исход неизвестен» (ADR-0020)', async () => {
    const task = await newTask();
    stub.respond(
      task.key,
      onAttempt(() => 'hang'),
    );
    const doomed = await stand.startWorker({ LEASE_SECONDS: '8' });
    await vi.waitFor(() => expect(stub.received(task.key, 'attempt')).toHaveLength(1), {
      ...UNTIL,
      interval: 20,
    });
    doomed.kill('SIGKILL');
    await doomed.exited;

    // Исполнитель провёл выплату и сообщил итог: срока следующего действия у задания больше нет.
    await stand.sendMessage({
      operationKey: task.key,
      messageNumber: 2,
      kind: 'result',
      result: { paymentDocumentNumber: 'ПП-9001', executedAt: new Date().toISOString() },
    });
    expect((await stand.operatorCard(task.number)).nextAction).toBeNull();
    worker = await startWorker();

    await vi.waitFor(async () => {
      const { journal, status } = await stand.operatorCard(task.number);
      expect(status).toBe('done');
      expect(
        journal.flatMap((entry) =>
          entry.type === 'attempt' ? [[entry.attemptNumber, entry.outcome]] : [],
        ),
      ).toEqual([[1, 'unknown']]);
    }, UNTIL);
    expect(stub.received(task.key, 'attempt')).toHaveLength(1);
  });

  it('остановка процесса: новые задания не берутся, начатый обмен завершается и его исход записан', async () => {
    const started = await newTask();
    const gate = Promise.withResolvers<void>();
    stub.respond(
      started.key,
      onAttempt(() => receipt(started.key, gate.promise)),
    );
    worker = await startWorker();
    await vi.waitFor(() => expect(stub.received(started.key, 'attempt')).toHaveLength(1), UNTIL);

    const closing = worker.close();
    worker = null;
    const late = await newTask();
    gate.resolve();
    await closing;

    expect(await attempts(started.number)).toEqual([
      { attempt_number: 1, trigger: 'system', outcome: 'receipt' },
    ]);
    expect((await stand.card(started.number)).status).toBe('accepted');
    // Других фоновых процессов на стенде нет: после остановки задание никто не возьмёт.
    expect(stub.received(late.key)).toEqual([]);
    expect(await attempts(late.number)).toEqual([]);
  });
});
