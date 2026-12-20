import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { INestApplication } from '@nestjs/common';
import { type RunningEmulator, startEmulator } from '@obmen/emulator/testing';
import {
  auditListSchema,
  initiatorCountersSchema,
  initiatorTaskCardSchema,
  initiatorTaskListSchema,
  MISMATCH_CATEGORIES,
  operatorCountersSchema,
  operatorQueueSchema,
  operatorTaskCardSchema,
  operatorTaskListSchema,
  type OperatorTaskCard,
  type OperatorTaskListItem,
  QUEUE_REASONS,
  type ReconciliationMismatch,
  reconciliationRunListSchema,
  reconciliationRunSchema,
  TASK_STATUSES,
  type TaskStatus,
  type TechState,
  unparsedMessageListSchema,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiApp } from '../src/api-app.js';
import { DEMO_ACCOUNTS } from '../src/auth/demo-accounts.js';
import { type EmulatorOperationSummary, emulatorConsole } from './support/emulator-console.js';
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
/** Расхождения сверки: несовпадения, которые разбирает оператор (ADR-0009). */
const DISCREPANCIES: readonly string[] = MISMATCH_CATEGORIES.filter(
  (category) => category !== 'applied' && category !== 'already_resolved',
);
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Начало ключа операции для поиска на пульте. Ключ — UUIDv7: первые 6 знаков — время создания
 * с шагом ~4,7 ч, поэтому 5000 заданий за 30 дней — это ~150 запросов по десяткам операций.
 * Пульт ищет часть ключа где угодно в нём: изредка в ответ попадает и другая операция, сверке
 * она не мешает.
 */
const KEY_PREFIX_LENGTH = 6;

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
  /** Сколько заданий в «Нет результата» и «Принято исполнителем» сразу после заполнения. */
  let noResultAfterFill: number;
  let acceptedAfterFill: number;
  /** Когда запущен migrate: демо-данные считают «сейчас» не раньше этого момента. */
  let fillStartedAt: Date;
  /** Расхождения из запусков сверки в демо-данных: по одному на запись очереди. */
  let seededDiscrepancies: ReconciliationMismatch[];
  /** Ключи операций, по которым заложены несовпадения: их состояние у исполнителя другое. */
  let seededTheirs: Map<string, ReconciliationMismatch['theirs']>;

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

  const emulatorApi = () => emulatorConsole(executorUrl());

  /**
   * Операции эмулятора по ключам: запрос на каждое начало ключа, а не на каждую операцию.
   * 5000 запросов по одной операции шли больше минуты, а под нагрузкой — дольше срока проверки.
   */
  const emulatorOperations = async (keys: string[]) => {
    const operations = new Map<string, EmulatorOperationSummary>();
    for (const prefix of new Set(keys.map((key) => key.slice(0, KEY_PREFIX_LENGTH)))) {
      const found = await emulatorApi().findOperations(prefix);
      // Пульт отдаёт не больше EMULATOR_LIST_LIMIT за запрос: лишние выпали бы из сверки молча.
      expect(found.items.length, `операции с началом ключа ${prefix}`).toBe(found.total);
      for (const operation of found.items) operations.set(operation.operationKey, operation);
    }
    return operations;
  };

  const operatorTasks = async (query: string) => {
    const response = await http(app).get(`/api/operator/tasks?${query}`).set('Cookie', operator);
    expect(response.status).toBe(200);
    return operatorTaskListSchema.parse(response.body);
  };

  const operatorCard = async (number: number) => {
    const response = await http(app).get(`/api/operator/tasks/${number}`).set('Cookie', operator);
    expect(response.status).toBe(200);
    return operatorTaskCardSchema.parse(response.body);
  };

  const queue = async () => {
    const response = await http(app).get('/api/operator/queue').set('Cookie', operator);
    expect(response.status).toBe(200);
    return operatorQueueSchema.parse(response.body);
  };

  const group = async (reason: string) => {
    const found = (await queue()).groups.find((candidate) => candidate.reason === reason);
    if (found === undefined) throw new Error(`Нет группы очереди ${reason}`);
    return found;
  };

  const groupTotal = async (reason: string) => (await group(reason)).total;

  /** Открытые записи «Расхождение по сверке» в очереди. */
  const openDiscrepancyRecords = async () =>
    (await group('discrepancy')).items.flatMap((item) => item.records.map((record) => record.id));

  const reconciliationRuns = async () => {
    const response = await http(app)
      .get('/api/operator/reconciliations?size=25')
      .set('Cookie', operator);
    expect(response.status).toBe(200);
    return reconciliationRunListSchema.parse(response.body);
  };

  const reconciliationRun = async (id: string) => {
    const response = await http(app)
      .get(`/api/operator/reconciliations/${id}`)
      .set('Cookie', operator);
    expect(response.status).toBe(200);
    return reconciliationRunSchema.parse(response.body);
  };

  const audit = async (query: string) => {
    const response = await http(app).get(`/api/operator/audit?${query}`).set('Cookie', operator);
    expect(response.status).toBe(200);
    return auditListSchema.parse(response.body);
  };

  const isDiscrepancy = (mismatch: ReconciliationMismatch) =>
    DISCREPANCIES.includes(mismatch.category);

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
    fillStartedAt = new Date();
    const migrate = await startEntrypoint('src/migrate.ts', migrateEnv).exited;
    // Ошибка заполнения — в логе migrate (JSON), а не в stderr.
    expect(migrate.exitCode, migrate.stderr || JSON.stringify(migrate.logs.at(-1))).toBe(0);
    migrateLogs = migrate.logs;

    app = await createApiApp(
      testSettings({ DATABASE_URL: appDb.url, EXECUTOR_URL: executorUrl(), LOG_LEVEL: 'error' }),
    );
    await app.init();
    operator = await signIn(app, DEMO_LOGINS.operator);
    noResultAfterFill = await groupTotal('no_result');
    acceptedAfterFill = (await operatorTasks('status=accepted')).total;

    // Запуски сверки в демо-данных — до проверок, которые запускают новую сверку.
    const mismatches: ReconciliationMismatch[] = [];
    for (const run of (await reconciliationRuns()).items) {
      mismatches.push(...(await reconciliationRun(run.id)).mismatches);
    }
    seededTheirs = new Map(mismatches.map((mismatch) => [mismatch.operationKey, mismatch.theirs]));
    const byRecord = new Map<string, ReconciliationMismatch>();
    for (const mismatch of mismatches.filter(isDiscrepancy)) {
      byRecord.set(mismatch.record?.id ?? `без записи ${mismatch.id}`, mismatch);
    }
    seededDiscrepancies = [...byRecord.values()];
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
    // «Секунды, а не минуты» — это время без нагрузки: 8–9 с в compose, 8–16 с здесь.
    // Граница ловит возврат к заполнению минутами (настоящий обмен 5000 заданий, ADR-0019), а не
    // меряет скорость: под полными прогонами параллельных стендов заполнение доходило до 76 с,
    // и граница 60 с падала от чужой нагрузки. Поэтому 120 с.
    expect(filled?.durationMs).toBeLessThan(120_000);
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

  it('в каждой причине очереди есть задания, есть неразобранные сообщения и разобранные', async () => {
    const { groups } = await queue();
    for (const reason of QUEUE_REASONS) {
      expect(groups.find((group) => group.reason === reason)?.total, reason).toBeGreaterThan(0);
    }
    const counters = operatorCountersSchema.parse(
      (await http(app).get('/api/operator/counters').set('Cookie', operator)).body,
    );
    expect(counters.unparsedMessages).toBeGreaterThan(0);

    const resolved = unparsedMessageListSchema.parse(
      (
        await http(app)
          .get('/api/operator/unparsed-messages?state=resolved')
          .set('Cookie', operator)
      ).body,
    );
    expect(resolved.total).toBeGreaterThan(0);
    for (const message of resolved.items) {
      expect(message.resolution?.comment, `сообщение ${message.id}`).toBeTruthy();
    }
  });

  it('у задания в «Долго не доставляется» на пульте включён сбой недоступности до выключения', async () => {
    const slow = await group('slow_delivery');
    const unavailable = new Set(
      (await emulatorApi().faults()).flatMap((fault) =>
        fault.kind === 'unavailable' && fault.remaining === null && fault.operationKey !== null
          ? [fault.operationKey]
          : [],
      ),
    );

    expect(slow.items.filter((item) => unavailable.has(item.operationKey))).not.toHaveLength(0);
    for (const item of slow.items) {
      expect(item.task?.status).toBe('sending');
      // Без сбоя в группе бывают только свежие «Передаётся»: созданы за секунды до заполнения и
      // переходят порог позже его начала, сколько бы ни шёл прогон. Задания, которые были
      // в группе уже при заполнении, без сбоя доставились бы, как только запустится фоновый процесс.
      if (!unavailable.has(item.operationKey)) {
        expect(Date.parse(item.since), `задание № ${item.task?.number}`).toBeGreaterThan(
          fillStartedAt.getTime(),
        );
      }
    }
  });

  it('в прошлом два запуска сверки: расхождения шести видов, разобранные с комментарием и нет', async () => {
    const history = await reconciliationRuns();
    expect(history.total).toBe(2);
    expect(history.items.map((run) => run.state)).toEqual(['completed', 'completed']);
    // Второй запуск застал разобранное после первого: «уже разобрано», записи заново нет.
    expect(history.items[0]?.totals?.already_resolved).toBeGreaterThan(0);

    // Каждое расхождение — одного из видов сверки и с теми сторонами, что у вида.
    const expectEach = (category: string, shape: Record<string, unknown>) => {
      const found = seededDiscrepancies.filter((mismatch) => mismatch.category === category);
      expect(found.length, category).toBeGreaterThan(0);
      for (const mismatch of found) expect(mismatch, category).toMatchObject(shape);
      return found;
    };
    expectEach('done_mismatch', {
      critical: false,
      ours: { status: 'done' },
      theirs: { state: 'accepted', executionCount: 0 },
    });
    // Исполнитель отказал и исполнил, не сообщив: на пульте доставлен только отказ.
    for (const mismatch of expectEach('rejected_executed', {
      critical: true,
      ours: { status: 'rejected' },
      theirs: { state: 'executed', executionCount: 1 },
    })) {
      const operation = await emulatorApi().operation(mismatch.operationKey);
      expect(
        operation?.messages.map((m) => [m.messageNumber, m.kind, m.deliveredAt !== null]),
      ).toEqual([[1, 'rejection', true]]);
    }
    // Исполнитель отказал, а операцию оставил принятой: на пульте тоже доставлен только отказ.
    for (const mismatch of expectEach('rejected_accepted', {
      critical: false,
      ours: { status: 'rejected' },
      theirs: { state: 'accepted', executionCount: 0 },
      summary: 'Возможна двойная выплата · у исполнителя принято, не исполнено',
    })) {
      const operation = await emulatorApi().operation(mismatch.operationKey);
      expect(
        operation?.messages.map((m) => [m.messageNumber, m.kind, m.deliveredAt !== null]),
      ).toEqual([[1, 'rejection', true]]);
    }
    expectEach('executed_twice', {
      critical: true,
      theirs: { state: 'executed', executionCount: 2 },
    });
    expectEach('unknown_operation', { critical: false, taskNumber: null, ours: null });
    for (const mismatch of expectEach('receipt_missing', { critical: false, theirs: null })) {
      expect(mismatch.ours?.receiptAt).not.toBeNull();
    }

    const resolved = seededDiscrepancies.filter((mismatch) => mismatch.record?.resolution);
    const open = seededDiscrepancies.filter((mismatch) => mismatch.record?.resolution === null);
    expect(resolved.length + open.length).toBe(seededDiscrepancies.length);
    expect(resolved.some((mismatch) => mismatch.critical)).toBe(true);
    expect(open.some((mismatch) => mismatch.critical)).toBe(true);
    for (const mismatch of resolved) {
      expect(mismatch.record?.resolution?.comment, mismatch.summary).toBeTruthy();
    }
    // Неразобранные расхождения — в очереди оператора.
    expect((await openDiscrepancyRecords()).toSorted()).toEqual(
      open.map((mismatch) => mismatch.record?.id).toSorted(),
    );
  });

  it('в истории действия операторов: закрытия, возобновления, ручные повторы, разборы, сверки', async () => {
    for (const kind of ['closed', 'resumed', 'retry_now', 'resolved', 'reconciliation']) {
      const entries = await audit(`actor=operators&kind=${kind}&size=100`);
      expect(entries.total, kind).toBeGreaterThan(0);
      for (const entry of entries.items) {
        expect(entry.actor?.role, `${kind} ${entry.id}`).toBe('operator');
        if (kind === 'closed' || kind === 'resolved') {
          expect(entry.reason, `${kind} ${entry.id}`).toBeTruthy();
        }
      }
    }
    const resolved = await audit('actor=operators&kind=resolved&size=100');
    expect(new Set(resolved.items.map((entry) => entry.object))).toEqual(
      new Set(['queue_record', 'executor_message']),
    );
  });

  it('у всех трёх инициаторов есть задания; часть отклонённых заменена исправленными', async () => {
    const initiators = DEMO_ACCOUNTS.filter((account) => account.role === 'initiator');
    for (const { login } of initiators) {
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

    // Карточки читаются до первой заменённой: заменена почти каждая отклонённая.
    let replaced: OperatorTaskCard | undefined;
    for (const task of (await operatorTasks('status=rejected&size=100')).items) {
      const card = await operatorCard(task.number);
      if (card.replacedByNumber !== null) {
        replaced = card;
        break;
      }
    }
    expect(replaced).toBeDefined();
    const corrected = await operatorCard(replaced!.replacedByNumber!);
    expect(corrected.replacesNumber).toBe(replaced!.number);
  });

  it('у выполненного задания есть попытка, сведения, журнал действий и хронология со временем исполнения', async () => {
    const [done] = (await operatorTasks('status=done&size=25')).items;
    const card = await operatorCard(done!.number);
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
    const operations = await emulatorOperations(tasks.map((task) => task.operationKey));
    // У заданий с заложенным расхождением операция такая, какой её увидела сверка.
    const expected = (task: OperatorTaskListItem): OperationSummary => {
      if (!seededTheirs.has(task.operationKey)) return EXPECTED_OPERATION[task.techState];
      const theirs = seededTheirs.get(task.operationKey);
      return theirs ? { state: theirs.state, executionCount: theirs.executionCount ?? 0 } : null;
    };
    const mismatches: string[] = [];
    for (const task of tasks) {
      const operation = operations.get(task.operationKey);
      const actual = operation
        ? { state: operation.state, executionCount: operation.executionCount }
        : null;
      if (!operationMatches(expected(task), actual)) {
        mismatches.push(`№ ${task.number} ${task.techState}: ${JSON.stringify(actual)}`);
      }
    }
    expect(mismatches).toEqual([]);

    // И операции, которых у нас нет: их нашла сверка.
    const foreign = seededDiscrepancies.filter((mismatch) => mismatch.taskNumber === null);
    expect(foreign.length).toBeGreaterThan(0);
    const foreignOperations = await emulatorOperations(foreign.map((m) => m.operationKey));
    for (const mismatch of foreign) {
      expect(foreignOperations.get(mismatch.operationKey)).toMatchObject({
        state: mismatch.theirs?.state,
        executionCount: mismatch.theirs?.executionCount,
      });
    }

    const withOperation = tasks.filter((task) => expected(task) !== null);
    expect(await emulatorApi().operationsTotal()).toBe(withOperation.length + foreign.length);
  });

  it('результат и отказ у задания и у операции эмулятора совпадают, кроме заложенных расхождений', async () => {
    const sample = [
      ...(await operatorTasks('status=done&size=25&sort=amount')).items,
      ...(await operatorTasks('status=rejected&size=25')).items,
    ];
    // У заданий с расхождением исполнитель знает другое: это сверено выше, по снимку сверки.
    for (const task of sample.filter((t) => !seededTheirs.has(t.operationKey))) {
      const card = await operatorCard(task.number);
      const operation = await emulatorApi().operation(task.operationKey);
      expect(
        card.result && {
          paymentDocumentNumber: card.result.paymentDocument,
          executedAt: card.result.executedAt,
        },
      ).toEqual(operation?.result);
      expect(card.rejection && { code: card.rejection.code, message: card.rejection.text }).toEqual(
        operation?.rejection,
      );
    }
  });

  it('повторный migrate ничего не меняет', async () => {
    const before = await emulatorApi().operationsTotal();

    const again = await startEntrypoint('src/migrate.ts', migrateEnv).exited;

    expect(again.exitCode, again.stderr).toBe(0);
    expect(again.logs.map((record) => record.msg)).toContain(
      'Задания уже есть, демо-данные не заполняются',
    );
    expect((await operatorTasks('size=25')).total).toBe(5000);
    expect(await emulatorApi().operationsTotal()).toBe(before);
  });

  it('новая сверка за последние 30 дней находит ровно заложенные неразобранные расхождения', async () => {
    const queuedBefore = (await openDiscrepancyRecords()).toSorted();
    const now = Date.now();

    const started = await http(app)
      .post('/api/operator/reconciliations')
      .set('Cookie', operator)
      .send({ from: new Date(now - 30 * DAY_MS).toISOString(), to: new Date(now).toISOString() });

    expect(started.status).toBe(201);
    const run = reconciliationRunSchema.parse(started.body);
    expect(run.state).toBe('completed');
    const recordsOf = (mismatches: readonly ReconciliationMismatch[]) =>
      mismatches.map((mismatch) => `${mismatch.record?.id} ${mismatch.category}`).toSorted();
    const resolved = seededDiscrepancies.filter((mismatch) => mismatch.record?.resolution);
    const open = seededDiscrepancies.filter((mismatch) => mismatch.record?.resolution === null);
    expect(recordsOf(run.mismatches.filter(isDiscrepancy))).toEqual(recordsOf(open));
    expect(
      run.mismatches
        .filter((mismatch) => mismatch.category === 'already_resolved')
        .map((mismatch) => mismatch.record?.id)
        .toSorted(),
    ).toEqual(resolved.map((mismatch) => mismatch.record?.id).toSorted());
    // Нового в очереди нет: найденное уже стоит в ней.
    expect((await openDiscrepancyRecords()).toSorted()).toEqual(queuedBefore);
  });

  // Последняя проверка: запускает фоновые процессы, и данные начинают меняться.
  it('после старта фоновых процессов «Передаётся» доходят до итога, «Нет результата» остаются', async () => {
    const noResult = noResultAfterFill;
    // Свежие «Принято исполнителем» исполнятся (сверка выше могла применить их результат раньше).
    expect(acceptedAfterFill).toBeGreaterThan(noResult);
    // Не группа «Долго не доставляется»: к этому моменту в неё могли попасть и свежие
    // «Передаётся» — порог в минуту от заполнения под нагрузкой уже прошёл.
    const unavailable = (await emulatorApi().faults()).filter(
      (fault) => fault.kind === 'unavailable' && fault.operationKey !== null,
    ).length;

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

    // Остаются «Передаётся» только остановленные ошибкой формата (их повторяет оператор)
    // и задания со сбоем недоступности на пульте.
    const formatErrors = await groupTotal('format_error');
    await expect
      .poll(async () => (await operatorTasks('status=sending')).total, UNTIL)
      .toBe(formatErrors + unavailable);
    await expect
      .poll(async () => (await operatorTasks('status=accepted')).total, UNTIL)
      .toBe(noResult);
    expect(await groupTotal('no_result')).toBe(noResult);
    const stillWaiting = await operatorTasks('status=accepted&size=100');
    for (const task of stillWaiting.items.filter((t) => !seededTheirs.has(t.operationKey))) {
      expect(await emulatorApi().operation(task.operationKey)).toMatchObject({
        state: 'accepted',
        executionCount: 0,
      });
    }
  });
});

/** Логин инициатора задания по имени в списке оператора. */
function loginOf(task: OperatorTaskListItem): string {
  return DEMO_ACCOUNTS.find((account) => account.displayName === task.initiator.name)?.login ?? '';
}
