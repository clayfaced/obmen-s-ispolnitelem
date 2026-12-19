import type { INestApplicationContext } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyOperatorAction, type OperatorAction } from '../src/rules/index.js';
import { TASK_RULES_COLUMNS, taskRulesFromRow } from '../src/tasks/task-row.js';
import { writeDecision } from '../src/tasks/write-decision.js';
import { createWorkerApp } from '../src/worker-app.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { testSettings } from './support/settings.js';
import { receipt, type StubExecutor, startStubExecutor } from './support/stub-executor.js';

const WAIT = { timeout: 10_000, interval: 50 } as const;

/**
 * Уровень 2: что происходит, пока обмен в пути. Шаг 3 перечитывает задание под блокировкой
 * и решает по его текущему состоянию; остановка процесса дожидается начатых обменов.
 * Фоновый процесс запущен в процессе проверки, исполнитель — заглушка, которая отвечает с задержкой.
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
      // Аренда короткая: брошенную попытку подбирают через секунды.
      env: {
        RETRY_PAUSE_MIN_SECONDS: '30',
        RETRY_PAUSE_MAX_SECONDS: '30',
        EXECUTOR_TIMEOUT_MS: '3000',
        LEASE_SECONDS: '4',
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

  /** Действие оператора так, как его применит модуль действий: под блокировкой, по правилам ядра. */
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

  function attempts(taskNumber: number) {
    return stand.db
      .selectFrom('attempts')
      .select(['attempt_number', 'trigger', 'outcome'])
      .where('task_number', '=', taskNumber)
      .orderBy('attempt_number')
      .execute();
  }

  it('оператор закрыл задание, пока попытка в пути: сбой не планирует новую попытку, дальше идут запросы состояния', async () => {
    const task = await newTask();
    stub.respond(task.key, (request) =>
      request.kind === 'attempt'
        ? { status: 503, delayMs: 1_000 }
        : { status: 404, body: { error: 'operation_not_found', message: 'Такой операции нет' } },
    );
    worker = await startWorker();
    await vi.waitFor(() => expect(stub.received(task.key, 'attempt')).toHaveLength(1), WAIT);

    await operatorAction(task.number, { kind: 'consider_done', reason: 'Выплачено другим путём' });

    await vi.waitFor(
      () => expect(stub.received(task.key, 'status_query')).not.toHaveLength(0),
      WAIT,
    );
    expect(stub.received(task.key, 'attempt')).toHaveLength(1);
    expect(await attempts(task.number)).toEqual([
      { attempt_number: 1, trigger: 'system', outcome: 'temporary_failure' },
    ]);
    expect((await stand.card(task.number)).status).toBe('closed');
  });

  it('оператор закрыл задание, пока попытка в пути, а исполнитель её принял: квитанция применена, задание в очереди как «Сведения после закрытия»', async () => {
    const task = await newTask();
    stub.respond(task.key, () => receipt(task.key, 1_000));
    worker = await startWorker();
    await vi.waitFor(() => expect(stub.received(task.key, 'attempt')).toHaveLength(1), WAIT);

    await operatorAction(task.number, { kind: 'consider_done', reason: 'Выплачено другим путём' });

    await vi.waitFor(
      async () =>
        expect(await attempts(task.number)).toEqual([
          { attempt_number: 1, trigger: 'system', outcome: 'receipt' },
        ]),
      WAIT,
    );
    const card = await stand.card(task.number);
    expect(card.status).toBe('closed');
    expect(card.timeline.map((entry) => entry.text)).toContainEqual([
      'Исполнитель принял задание уже после закрытия. Результата пока нет',
    ]);
    const records = await stand.db
      .selectFrom('queue_records')
      .select(['kind', 'operation_key', 'resolved_at'])
      .where('task_number', '=', task.number)
      .execute();
    expect(records).toEqual([{ kind: 'after_close', operation_key: task.key, resolved_at: null }]);
  });

  it('оператор нажал «Повторить сейчас», пока попытка в пути: после сбоя следующая попытка идёт сразу, а не через паузу', async () => {
    const task = await newTask();
    stub.respond(task.key, (request) =>
      request.n === 1 ? { status: 503, delayMs: 1_000 } : receipt(task.key),
    );
    worker = await startWorker();
    await vi.waitFor(() => expect(stub.received(task.key, 'attempt')).toHaveLength(1), WAIT);

    await operatorAction(task.number, { kind: 'retry_now' });

    // Пауза автоповтора — 30 с; попытка «сейчас» приходит за секунды.
    await vi.waitFor(async () => expect((await stand.card(task.number)).status).toBe('accepted'), {
      timeout: 5_000,
      interval: 100,
    });
    expect(await attempts(task.number)).toEqual([
      { attempt_number: 1, trigger: 'system', outcome: 'temporary_failure' },
      { attempt_number: 2, trigger: 'retry_now', outcome: 'receipt' },
    ]);
  });

  it('процесс убит посреди попытки: после аренды другой процесс повторяет её с новым идентификатором, брошенная получает «исход неизвестен»', async () => {
    const task = await newTask();
    stub.respond(task.key, (request) => (request.n === 1 ? 'hang' : receipt(task.key)));
    const doomed = await stand.startWorker();
    await vi.waitFor(() => expect(stub.received(task.key, 'attempt')).toHaveLength(1), {
      timeout: 15_000,
      interval: 50,
    });

    doomed.kill('SIGKILL');
    await doomed.exited;
    worker = await startWorker();

    await vi.waitFor(async () => expect((await stand.card(task.number)).status).toBe('accepted'), {
      timeout: 15_000,
      interval: 200,
    });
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

  it('остановка процесса: новые задания не берутся, начатый обмен завершается и его исход записан', async () => {
    const started = await newTask();
    stub.respond(started.key, () => receipt(started.key, 1_500));
    worker = await startWorker();
    await vi.waitFor(() => expect(stub.received(started.key, 'attempt')).toHaveLength(1), WAIT);

    const closing = worker.close();
    worker = null;
    const late = await newTask();
    await closing;

    expect(await attempts(started.number)).toEqual([
      { attempt_number: 1, trigger: 'system', outcome: 'receipt' },
    ]);
    expect((await stand.card(started.number)).status).toBe('accepted');
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(stub.received(late.key)).toEqual([]);
    expect(await attempts(late.number)).toEqual([]);
  });
});
