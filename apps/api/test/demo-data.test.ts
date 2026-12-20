import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { type RunningEmulator, startEmulator } from '@obmen/emulator/testing';
import {
  initiatorCountersSchema,
  initiatorTaskCardSchema,
  initiatorTaskListSchema,
  operatorCountersSchema,
  operatorQueueSchema,
  operatorTaskCardSchema,
  operatorTaskListSchema,
  type OperatorTaskListItem,
  TASK_STATUSES,
  type TaskStatus,
  type TechState,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../src/api-app.js';
import { freePort } from './support/exchange-stand.js';
import { http } from './support/http.js';
import {
  type LogRecord,
  type RunningEntrypoint,
  startEntrypoint,
} from './support/run-entrypoint.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { testSettings } from './support/settings.js';
import { createTestDatabase, type TestDatabase } from './support/test-database.js';
import { UNTIL } from './support/wait.js';

const EXECUTOR_TOKEN = 'test-executor-token';
const BLOCKED_RECIPIENTS = 'RCP-018,RCP-024';
/** Причины очереди, которые есть в демо-данных. */
const DEMO_QUEUE_REASONS = ['no_result', 'format_error', 'contradiction', 'after_close'] as const;

interface ConsoleOperation {
  state: string;
  executionCount: number;
  result: { paymentDocumentNumber: string; executedAt: string } | null;
  rejection: { code: string; message: string } | null;
}

/**
 * Какой должна быть операция эмулятора у задания в этом техническом состоянии. Принятую операцию
 * со сроком исполнения эмулятор может исполнить в любой момент проверки: приёмника сообщений
 * у него нет, поэтому приложение об этом не узнает (см. {@link operationMatches}).
 */
const EXPECTED_OPERATION: Record<TechState, { state: string; executionCount: number } | null> = {
  awaiting_attempt: null,
  stopped_format_error: null,
  closed_without_receipt: null,
  awaiting_result: { state: 'accepted', executionCount: 0 },
  closed_with_receipt: { state: 'accepted', executionCount: 0 },
  result_received: { state: 'executed', executionCount: 1 },
  rejection_received: { state: 'rejected', executionCount: 0 },
};

type OperationSummary = { state: string; executionCount: number } | null;

/**
 * Операция в ожидаемом состоянии. Принятая может быть уже исполнена ровно один раз: срок
 * исполнения у части принятых операций наступает через секунды после заполнения.
 */
function operationMatches(expected: OperationSummary, actual: OperationSummary): boolean {
  const same = (a: OperationSummary, b: OperationSummary) =>
    JSON.stringify(a) === JSON.stringify(b);
  return (
    same(expected, actual) ||
    (expected?.state === 'accepted' && same(actual, { state: 'executed', executionCount: 1 }))
  );
}

describe('Демо-данные', () => {
  let appDb: TestDatabase;
  let emulatorDb: TestDatabase;
  let emulatorPort: number;
  let emulator: RunningEmulator | null = null;
  let app: INestApplication;
  let migrateEnv: Record<string, string>;
  let migrateLogs: LogRecord[];
  let operator: string;
  const workers: RunningEntrypoint[] = [];
  /** Сколько заданий в «Нет результата» сразу после заполнения. */
  let noResultAfterFill: number;

  const executorUrl = () => `http://127.0.0.1:${emulatorPort}`;

  /**
   * Эмулятор на том же порту и той же БД. По умолчанию сообщения ему отправлять некуда: приложение
   * не узнаёт, что эмулятор исполнил операцию, и до старта фоновых процессов данные не меняются.
   */
  const restartEmulator = async (env: Record<string, string> = {}) => {
    await emulator?.close();
    emulator = await startEmulator(
      {
        DATABASE_URL: emulatorDb.url,
        EXECUTOR_TOKEN,
        APP_MESSAGES_URL: 'http://127.0.0.1:9/api/executor/messages',
        BLOCKED_RECIPIENTS,
        ...env,
      },
      emulatorPort,
    );
  };

  const consoleApi = async <T>(path: string): Promise<{ status: number; body: T }> => {
    const response = await fetch(`${executorUrl()}/console/api${path}`);
    return { status: response.status, body: (await response.json()) as T };
  };

  const operatorTasks = async (query: string) => {
    const response = await http(app).get(`/api/operator/tasks?${query}`).set('Cookie', operator);
    expect(response.status).toBe(200);
    return operatorTaskListSchema.parse(response.body);
  };

  const queue = async () => {
    const response = await http(app).get('/api/operator/queue').set('Cookie', operator);
    expect(response.status).toBe(200);
    return operatorQueueSchema.parse(response.body);
  };

  const groupTotal = async (reason: string) =>
    (await queue()).groups.find((group) => group.reason === reason)?.total ?? 0;

  beforeAll(async () => {
    [appDb, emulatorDb, emulatorPort] = await Promise.all([
      createTestDatabase(),
      createTestDatabase(),
      freePort(),
    ]);
    await restartEmulator();

    migrateEnv = {
      APP_PROFILE: 'demo',
      LOG_LEVEL: 'info',
      DATABASE_URL: appDb.url,
      EXECUTOR_URL: executorUrl(),
      EXECUTOR_TOKEN,
    };
    const migrate = await startEntrypoint('src/migrate.ts', migrateEnv).exited;
    expect(migrate.exitCode, migrate.stderr).toBe(0);
    migrateLogs = migrate.logs;

    app = await createApiApp(
      testSettings({ DATABASE_URL: appDb.url, EXECUTOR_URL: executorUrl(), LOG_LEVEL: 'error' }),
    );
    await app.init();
    operator = await signIn(app, DEMO_LOGINS.operator);
    noResultAfterFill = await groupTotal('no_result');
  });

  afterAll(async () => {
    for (const worker of workers) worker.kill('SIGKILL');
    await Promise.all(workers.map((worker) => worker.exited));
    await app?.close();
    await emulator?.close();
    await Promise.all([appDb?.drop(), emulatorDb?.drop()]);
  });

  it('migrate заполняет 5000 заданий за секунды и пишет об этом в лог', async () => {
    const filled = migrateLogs.find((record) => record.msg.startsWith('Демо-данные заполнены'));

    expect(filled).toMatchObject({ level: 'info', service: 'migrate', tasks: 5000 });
    // Секунды, а не минуты: без нагрузки ~7 с, под нагрузкой параллельных прогонов — до ~20 с.
    expect(filled?.durationMs).toBeLessThan(60_000);
    expect((await operatorTasks('size=25')).total).toBe(5000);
  });

  it('в каждом статусе есть задания, большинство — «Выполнено»', async () => {
    const totals = {} as Record<TaskStatus, number>;
    for (const status of TASK_STATUSES) {
      totals[status] = (await operatorTasks(`status=${status}`)).total;
    }

    for (const status of TASK_STATUSES) expect(totals[status], status).toBeGreaterThan(0);
    expect(totals.done).toBeGreaterThan(5000 * 0.8);
  });

  it('в каждой причине очереди из демо-данных есть задания, есть неразобранные сообщения', async () => {
    const { groups } = await queue();
    for (const reason of DEMO_QUEUE_REASONS) {
      expect(groups.find((group) => group.reason === reason)?.total, reason).toBeGreaterThan(0);
    }
    const counters = operatorCountersSchema.parse(
      (await http(app).get('/api/operator/counters').set('Cookie', operator)).body,
    );
    expect(counters.unparsedMessages).toBeGreaterThan(0);
  });

  it('у всех трёх инициаторов есть задания; часть отклонённых заменена исправленными', async () => {
    for (const login of ['sokolova', 'lebedev', 'kovaleva']) {
      const cookie = await signIn(app, login);
      const list = initiatorTaskListSchema.parse(
        (await http(app).get('/api/initiator/tasks').set('Cookie', cookie)).body,
      );
      expect(list.total, login).toBeGreaterThan(500);
    }
    const sokolova = await signIn(app, DEMO_LOGINS.initiator);
    const counters = initiatorCountersSchema.parse(
      (await http(app).get('/api/initiator/counters').set('Cookie', sokolova)).body,
    );
    expect(counters.needsAction).toBeGreaterThan(0);

    const rejected = await operatorTasks('status=rejected&size=100');
    const cards = [];
    for (const task of rejected.items) {
      const response = await http(app)
        .get(`/api/operator/tasks/${task.number}`)
        .set('Cookie', operator);
      cards.push(operatorTaskCardSchema.parse(response.body));
    }
    const replaced = cards.filter((card) => card.replacedByNumber !== null);
    expect(replaced.length).toBeGreaterThan(0);
    const corrected = operatorTaskCardSchema.parse(
      (
        await http(app)
          .get(`/api/operator/tasks/${replaced[0]!.replacedByNumber}`)
          .set('Cookie', operator)
      ).body,
    );
    expect(corrected.replacesNumber).toBe(replaced[0]!.number);
  });

  it('у выполненного задания есть попытка, сведения, журнал действий и хронология со временем исполнения', async () => {
    const [done] = (await operatorTasks('status=done&size=25')).items;
    const card = operatorTaskCardSchema.parse(
      (await http(app).get(`/api/operator/tasks/${done!.number}`).set('Cookie', operator)).body,
    );
    const types = new Set(card.journal.map((entry) => entry.type));
    expect([...types]).toEqual(expect.arrayContaining(['attempt', 'info', 'action']));
    expect(card.result).not.toBeNull();

    const owner = await signIn(app, loginOf(done!));
    const initiatorCard = initiatorTaskCardSchema.parse(
      (await http(app).get(`/api/initiator/tasks/${done!.number}`).set('Cookie', owner)).body,
    );
    expect(initiatorCard.timeline.map((entry) => entry.kind)).toEqual([
      'task_created',
      'receipt',
      'result',
    ]);
    expect(initiatorCard.timeline.at(-1)?.text).toEqual([
      `Выплата произведена: платёжный документ ${card.result!.paymentDocument}, исполнено `,
      { at: card.result!.executedAt },
    ]);
  });

  it('состояние эмулятора согласовано: операция в том же состоянии, исполнена ровно один раз', async () => {
    const tasks: OperatorTaskListItem[] = [];
    for (let page = 1; tasks.length < 5000; page += 1) {
      tasks.push(...(await operatorTasks(`size=100&page=${page}&sort=number`)).items);
    }
    const mismatches: string[] = [];
    await inBatches(tasks, 5, async (task) => {
      const { status, body } = await consoleApi<ConsoleOperation>(
        `/operations/${task.operationKey}`,
      );
      const actual =
        status === 404 ? null : { state: body.state, executionCount: body.executionCount };
      if (!operationMatches(EXPECTED_OPERATION[task.techState], actual)) {
        mismatches.push(`№ ${task.number} ${task.techState}: ${JSON.stringify(actual)}`);
      }
    });
    expect(mismatches).toEqual([]);

    const withOperation = tasks.filter((task) => EXPECTED_OPERATION[task.techState] !== null);
    const operations = await consoleApi<{ total: number }>('/operations?limit=1');
    expect(operations.body.total).toBe(withOperation.length);
  });

  it('результат и отказ у задания и у операции эмулятора совпадают', async () => {
    const sample = [
      ...(await operatorTasks('status=done&size=25&sort=amount')).items,
      ...(await operatorTasks('status=rejected&size=25')).items,
    ];
    for (const task of sample) {
      const card = operatorTaskCardSchema.parse(
        (await http(app).get(`/api/operator/tasks/${task.number}`).set('Cookie', operator)).body,
      );
      const { body } = await consoleApi<ConsoleOperation>(`/operations/${task.operationKey}`);
      expect(
        card.result && {
          paymentDocumentNumber: card.result.paymentDocument,
          executedAt: card.result.executedAt,
        },
      ).toEqual(body.result);
      expect(card.rejection && { code: card.rejection.code, message: card.rejection.text }).toEqual(
        body.rejection,
      );
    }
  });

  it('повторный migrate ничего не меняет', async () => {
    const before = await consoleApi<{ total: number }>('/operations?limit=1');

    const again = await startEntrypoint('src/migrate.ts', migrateEnv).exited;

    expect(again.exitCode, again.stderr).toBe(0);
    expect(again.logs.map((record) => record.msg)).toContain(
      'Задания уже есть, демо-данные не заполняются',
    );
    expect((await operatorTasks('size=25')).total).toBe(5000);
    expect((await consoleApi<{ total: number }>('/operations?limit=1')).body.total).toBe(
      before.body.total,
    );
  });

  // Последняя проверка: запускает фоновые процессы, и данные начинают меняться.
  it('после старта фоновых процессов «Передаётся» доходят до итога, «Нет результата» остаются', async () => {
    const noResult = noResultAfterFill;
    const accepted = (await operatorTasks('status=accepted')).total;
    expect(accepted).toBeGreaterThan(noResult);

    // Как в compose: API принимает сообщения эмулятора, эмулятор работает в обычном цикле.
    const server = (await app.listen(0, '127.0.0.1')) as Server;
    const apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await restartEmulator({
      APP_MESSAGES_URL: `${apiUrl}/api/executor/messages`,
      EXECUTION_DELAY_SECONDS: '1',
      POLL_INTERVAL_MS: '100',
    });
    for (let i = 0; i < 2; i += 1) {
      const worker = startEntrypoint('src/worker.ts', {
        ...migrateEnv,
        WORKER_POLL_INTERVAL_MS: '200',
      });
      workers.push(worker);
    }
    for (const worker of workers) {
      await worker.waitForLog((record) => record.msg === 'Фоновый процесс запущен');
    }

    // Остаются «Передаётся» только остановленные ошибкой формата: их повторяет оператор.
    const formatErrors = await groupTotal('format_error');
    await expect
      .poll(async () => (await operatorTasks('status=sending')).total, UNTIL)
      .toBe(formatErrors);
    await expect
      .poll(async () => (await operatorTasks('status=accepted')).total, UNTIL)
      .toBe(noResult);
    expect(await groupTotal('no_result')).toBe(noResult);
    const stillWaiting = await operatorTasks('status=accepted&size=100');
    for (const task of stillWaiting.items) {
      const { body } = await consoleApi<ConsoleOperation>(`/operations/${task.operationKey}`);
      expect(body).toMatchObject({ state: 'accepted', executionCount: 0 });
    }
  });
});

/** Логин инициатора задания по имени в списке оператора. */
function loginOf(task: OperatorTaskListItem): string {
  const logins: Record<string, string> = {
    'Анна Соколова': 'sokolova',
    'Игорь Лебедев': 'lebedev',
    'Марина Ковалёва': 'kovaleva',
  };
  return logins[task.initiator.name] ?? '';
}

async function inBatches<T>(items: T[], size: number, run: (item: T) => Promise<void>) {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(run));
  }
}
