import { randomUUID } from 'node:crypto';
import {
  apiErrorSchema,
  auditListSchema,
  operatorQueueSchema,
  type QueueItem,
  queueRecordResolutionSchema,
  type ReconciliationRun,
  reconciliationRunListSchema,
  reconciliationRunSummarySchema,
  reconciliationRunSchema,
  type TaskStatus,
  taskChangedDetailsSchema,
} from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS } from './support/session.js';
import {
  operationState,
  type StubExecutor,
  type StubReply,
  startStubExecutor,
} from './support/stub-executor.js';
import { insertTask } from './support/task-seeds.js';

const RUNS = '/api/operator/reconciliations';

/** Операция в списке исполнителя за период. */
const listed = (
  operationKey: string,
  state: 'accepted' | 'executed' | 'rejected',
  overrides: Record<string, unknown> = {},
  executionCount = state === 'executed' ? 1 : 0,
) => ({ ...operationState(operationKey, state, overrides), executionCount });

const executedWith = (paymentDocumentNumber: string) => ({
  result: { paymentDocumentNumber, executedAt: '2026-06-01T10:00:00.000Z' },
});

/**
 * Уровень 2: расхождения сверки в очереди оператора и история запусков (ADR-0009, ADR-0014,
 * ADR-0016) на настоящем PostgreSQL с заглушкой исполнителя. Каждое расхождение — запись очереди
 * «Расхождение по сверке» со ссылкой на запуск; повторная сверка узнаёт расхождение по отпечатку
 * содержания. Каждая проверка сверяет свой период: задания других проверок в него не попадают.
 */
describe('Расхождения сверки в очереди и история запусков', () => {
  let stub: StubExecutor;
  let stand: ExchangeStand;
  let seeded = 0;
  let day = 0;

  beforeAll(async () => {
    stub = await startStubExecutor();
    stand = await startExchangeStand({ executorUrl: stub.url, workers: 0 });
  });

  afterEach(() => {
    stub.respondToList(() => ({ status: 200, body: { items: [], nextCursor: null } }));
  });

  afterAll(async () => {
    await stand?.close();
    await stub?.close();
  });

  /** Свой день для проверки: задания создаются в нём, сверка идёт за него. */
  function nextPeriod() {
    const from = new Date(Date.UTC(2026, 6, 1 + day++));
    return {
      from: from.toISOString(),
      to: new Date(from.getTime() + 86_400_000).toISOString(),
      createdAt: new Date(from.getTime() + 9 * 3_600_000).toISOString(),
    };
  }

  /** Задание прямо в БД: фоновых процессов на стенде нет. */
  async function seedTask(state: TaskStatus, createdAt: string) {
    const number = await insertTask(stand.db, {
      initiator: DEMO_LOGINS.initiator,
      recipientCode: 'RCP-005',
      amountKopecks: 700_00 + seeded++,
      state,
      createdAt,
      updatedAt: createdAt,
      rules: { nextActionAt: null },
    });
    return { number, operationKey: await stand.operationKey(number) };
  }

  function listOperations(items: object[]) {
    stub.respondToList((): StubReply => ({ status: 200, body: { items, nextCursor: null } }));
  }

  async function reconcile(period: { from: string; to: string }): Promise<ReconciliationRun> {
    const response = await http(stand.api.app)
      .post(RUNS)
      .set('Cookie', stand.operator)
      .send({ from: period.from, to: period.to });
    expect(response.status, JSON.stringify(response.body)).toBe(201);
    return reconciliationRunSchema.parse(response.body);
  }

  async function readRun(id: string): Promise<ReconciliationRun> {
    const response = await http(stand.api.app).get(`${RUNS}/${id}`).set('Cookie', stand.operator);
    expect(response.status).toBe(200);
    return reconciliationRunSchema.parse(response.body);
  }

  /** Элементы группы «Расхождение по сверке» с этим ключом операции. */
  async function queuedDiscrepancies(operationKey: string): Promise<QueueItem[]> {
    const response = await http(stand.api.app)
      .get('/api/operator/queue')
      .set('Cookie', stand.operator);
    const group = operatorQueueSchema
      .parse(response.body)
      .groups.find((candidate) => candidate.reason === 'discrepancy');
    return group?.items.filter((item) => item.operationKey === operationKey) ?? [];
  }

  async function resolve(recordId: string, body: object) {
    const response = await http(stand.api.app)
      .post(`/api/operator/queue-records/${recordId}/resolve`)
      .set('Cookie', stand.operator)
      .send(body);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    return queueRecordResolutionSchema.parse(response.body);
  }

  const mismatchOf = (run: ReconciliationRun, operationKey: string) => {
    const found = run.mismatches.filter((mismatch) => mismatch.operationKey === operationKey);
    expect(found).toHaveLength(1);
    return found[0]!;
  };

  it('каждое расхождение — запись очереди «Расхождение по сверке»: критичность, запуск, суть; без задания — по ключу операции', async () => {
    const period = nextPeriod();
    const rejected = await seedTask('rejected', period.createdAt);
    const done = await seedTask('done', period.createdAt);
    const foreign = randomUUID();
    const before = await stand.operatorCard(rejected.number);
    listOperations([
      listed(rejected.operationKey, 'executed', executedWith('ПП-7701')),
      listed(done.operationKey, 'accepted'),
      listed(foreign, 'executed', executedWith('ПП-7702')),
    ]);

    const run = await reconcile(period);

    const runRef = { id: run.id, startedBy: run.startedBy, startedAt: run.startedAt };
    expect(run.startedBy.name).toBe('Олег Миронов');
    const [rejectedItem] = await queuedDiscrepancies(rejected.operationKey);
    const [doneItem] = await queuedDiscrepancies(done.operationKey);
    const [foreignItem] = await queuedDiscrepancies(foreign);
    expect(rejectedItem).toMatchObject({
      task: { number: rejected.number },
      records: [
        {
          kind: 'discrepancy',
          kindLabel: 'Расхождение по сверке',
          critical: true,
          summary: 'Возможна двойная выплата · исполнено, документ ПП-7701',
          reconciliationRun: runRef,
        },
      ],
    });
    expect(doneItem).toMatchObject({
      task: { number: done.number },
      records: [
        {
          critical: false,
          summary: 'Выплата под сомнением · у исполнителя не исполнена',
          reconciliationRun: runRef,
        },
      ],
    });
    expect(foreignItem).toMatchObject({
      task: null,
      operationKey: foreign,
      records: [
        {
          critical: false,
          summary: 'Выплата без задания · документ ПП-7702',
          reconciliationRun: runRef,
        },
      ],
    });
    // Страница запуска ведёт к тем же записям; они ещё не разобраны.
    expect(
      [rejected.operationKey, done.operationKey, foreign].map((key) => mismatchOf(run, key).record),
    ).toEqual(
      [rejectedItem, doneItem, foreignItem].map((item) => ({
        id: item!.records[0]!.id,
        resolution: null,
      })),
    );

    // Новая запись очереди меняет версию карточки; действие по старой версии отвергается,
    // и оператор видит, что нашла сверка.
    const card = await stand.operatorCard(rejected.number);
    expect(card.version).toBe(before.version + 1);
    expect(card.queueRecords.map((record) => record.id)).toEqual([rejectedItem!.records[0]!.id]);
    const stale = await http(stand.api.app)
      .post(`/api/operator/tasks/${rejected.number}/query-state`)
      .set('Cookie', stand.operator)
      .send({ version: before.version });
    expect(stale.status).toBe(409);
    const changed = taskChangedDetailsSchema.parse(apiErrorSchema.parse(stale.body).details);
    expect(
      changed.changes.map((entry) => [entry.actor, entry.text, entry.reconciliationRun]),
    ).toEqual([
      [
        null,
        [
          'Критическое расхождение по сверке: Возможна двойная выплата · исполнено, документ ПП-7701',
        ],
        runRef,
      ],
    ]);
  });

  it('разобранное расхождение повторная сверка не поднимает: «уже разобрано», а изменилось содержание — новая запись', async () => {
    const period = nextPeriod();
    const done = await seedTask('done', period.createdAt);
    const foreign = randomUUID();
    listOperations([listed(done.operationKey, 'accepted'), listed(foreign, 'accepted')]);
    const first = await reconcile(period);
    const card = await stand.operatorCard(done.number);
    const [doneRecord] = card.queueRecords;
    const foreignRecord = mismatchOf(first, foreign).record!;
    await resolve(doneRecord!.id, {
      version: card.version,
      comment: 'Исполнитель подтвердил выплату',
    });
    await resolve(foreignRecord.id, { comment: 'Тестовая операция исполнителя' });
    const versionAfterResolve = (await stand.operatorCard(done.number)).version;

    const again = await reconcile(period);

    expect(again.totals).toMatchObject({
      done_mismatch: 0,
      unknown_operation: 0,
      already_resolved: 2,
    });
    const resolvedBy = { by: { name: 'Олег Миронов' } };
    expect(mismatchOf(again, done.operationKey)).toMatchObject({
      category: 'already_resolved',
      categoryLabel: 'Уже разобрано',
      critical: false,
      summary: 'Выплата под сомнением · у исполнителя не исполнена',
      record: {
        id: doneRecord!.id,
        resolution: { ...resolvedBy, comment: 'Исполнитель подтвердил выплату' },
      },
    });
    expect(mismatchOf(again, foreign)).toMatchObject({
      category: 'already_resolved',
      taskNumber: null,
      record: {
        id: foreignRecord.id,
        resolution: { ...resolvedBy, comment: 'Тестовая операция исполнителя' },
      },
    });
    expect(await queuedDiscrepancies(done.operationKey)).toEqual([]);
    expect(await queuedDiscrepancies(foreign)).toEqual([]);
    expect((await stand.operatorCard(done.number)).version).toBe(versionAfterResolve);
    // Первый запуск показывает разбор своих расхождений.
    expect((await readRun(first.id)).mismatches.map((m) => m.record?.resolution?.comment)).toEqual(
      expect.arrayContaining(['Исполнитель подтвердил выплату', 'Тестовая операция исполнителя']),
    );

    // У исполнителя отказ вместо «принята»: это другое расхождение.
    listOperations([listed(done.operationKey, 'rejected'), listed(foreign, 'accepted')]);
    const changed = await reconcile(period);

    const mismatch = mismatchOf(changed, done.operationKey);
    expect(mismatch).toMatchObject({
      category: 'done_mismatch',
      summary: 'Выплата под сомнением · у исполнителя отказ: Получатель заблокирован',
      record: { resolution: null },
    });
    expect(mismatch.record?.id).not.toBe(doneRecord!.id);
    expect(mismatchOf(changed, foreign).category).toBe('already_resolved');
    const [queued] = await queuedDiscrepancies(done.operationKey);
    expect(queued?.records.map((record) => record.id)).toEqual([mismatch.record?.id]);
  });

  it('неразобранное расхождение повторная сверка не дублирует: та же запись, версия карточки прежняя', async () => {
    const period = nextPeriod();
    const accepted = await seedTask('accepted', period.createdAt);
    stub.respond(accepted.operationKey, () => ({
      status: 404,
      body: { error: 'operation_not_found', message: 'Такой операции нет' },
    }));
    const first = await reconcile(period);
    const version = (await stand.operatorCard(accepted.number)).version;

    const again = await reconcile(period);

    const record = mismatchOf(first, accepted.operationKey).record;
    expect(mismatchOf(again, accepted.operationKey)).toMatchObject({
      category: 'receipt_missing',
      record: { id: record?.id, resolution: null },
    });
    const queued = await queuedDiscrepancies(accepted.operationKey);
    expect(queued.map((item) => item.records.map((r) => r.id))).toEqual([[record?.id]]);
    expect((await stand.operatorCard(accepted.number)).version).toBe(version);
  });

  it('карточка задания, которое изменила сверка, ссылается на запуск и на того, кто его начал', async () => {
    const period = nextPeriod();
    const accepted = await seedTask('accepted', period.createdAt);
    listOperations([listed(accepted.operationKey, 'executed', executedWith('ПП-7703'))]);

    const run = await reconcile(period);

    const card = await stand.operatorCard(accepted.number);
    const runRef = { id: run.id, startedBy: run.startedBy, startedAt: run.startedAt };
    expect(run.startedBy.name).toBe('Олег Миронов');
    expect(card.status).toBe('done');
    const fromReconciliation = card.journal.filter(
      (entry) =>
        (entry.type === 'info' || entry.type === 'action') && entry.reconciliationRun !== null,
    );
    expect(fromReconciliation).toEqual([
      expect.objectContaining({
        type: 'info',
        source: 'reconciliation',
        reconciliationRun: runRef,
      }),
      expect.objectContaining({
        type: 'action',
        action: 'result',
        actor: null,
        reconciliationRun: runRef,
      }),
    ]);
  });

  it('разбор расхождения в журнале действий ссылается на запуск сверки', async () => {
    const period = nextPeriod();
    const done = await seedTask('done', period.createdAt);
    const foreign = randomUUID();
    listOperations([listed(foreign, 'rejected')]);
    const run = await reconcile(period);
    const card = await stand.operatorCard(done.number);
    await resolve(card.queueRecords[0]!.id, { version: card.version, comment: 'Проверено' });
    await resolve(mismatchOf(run, foreign).record!.id, { comment: 'Не наша операция' });

    const journal = auditListSchema
      .parse(
        (
          await http(stand.api.app)
            .get('/api/operator/audit?kind=resolved,reconciliation&size=100')
            .set('Cookie', stand.operator)
        ).body,
      )
      .items.filter((entry) => entry.reconciliationRunId === run.id);

    expect(
      journal.map((entry) => [
        entry.kind,
        entry.object,
        entry.taskNumber,
        entry.actor?.name ?? null,
      ]),
    ).toEqual([
      ['resolved', 'queue_record', null, 'Олег Миронов'],
      ['resolved', 'queue_record', done.number, 'Олег Миронов'],
      ['reconciliation', 'reconciliation_run', null, 'Олег Миронов'],
      ['reconciliation', 'queue_record', null, null],
      ['reconciliation', 'task', done.number, null],
      ['reconciliation', 'reconciliation_run', null, 'Олег Миронов'],
    ]);
  });

  it('история запусков: кто, когда, за какой период, итоги и сколько расхождений не разобрано; новые первыми', async () => {
    const period = nextPeriod();
    const done = await seedTask('done', period.createdAt);
    listOperations([listed(done.operationKey, 'accepted')]);
    const older = await reconcile(period);
    const card = await stand.operatorCard(done.number);
    await resolve(card.queueRecords[0]!.id, { version: card.version, comment: 'Проверено' });
    listOperations([listed(done.operationKey, 'rejected')]);
    const newer = await reconcile(period);

    const response = await http(stand.api.app).get(RUNS).set('Cookie', stand.operator);

    expect(response.status).toBe(200);
    const history = reconciliationRunListSchema.parse(response.body);
    expect(history).toMatchObject({ page: 1, size: 25 });
    expect(history.items.slice(0, 2)).toEqual([
      {
        ...withoutMismatches(newer),
        discrepancies: 1,
        unresolved: 1,
      },
      {
        ...withoutMismatches(older),
        discrepancies: 1,
        unresolved: 0,
      },
    ]);
    const starts = history.items.map((item) => Date.parse(item.startedAt));
    expect(starts).toEqual([...starts].sort((a, b) => b - a));
    expect(history.total).toBe(
      Number(
        (
          await stand.db
            .selectFrom('reconciliation_runs')
            .select((eb) => eb.fn.countAll<string>().as('count'))
            .executeTakeFirstOrThrow()
        ).count,
      ),
    );

    const second = reconciliationRunListSchema.parse(
      (await http(stand.api.app).get(`${RUNS}?page=2&size=25`).set('Cookie', stand.operator)).body,
    );
    expect(second).toMatchObject({ page: 2, size: 25, total: history.total });
  });

  it('история: неверная страница — 400 с полем, без сессии — 401, инициатор — 403', async () => {
    const wrongSize = await http(stand.api.app).get(`${RUNS}?size=7`).set('Cookie', stand.operator);
    const anonymous = await http(stand.api.app).get(RUNS);
    const initiator = await http(stand.api.app).get(RUNS).set('Cookie', stand.initiator);

    expect(wrongSize.status).toBe(400);
    expect(apiErrorSchema.parse(wrongSize.body)).toMatchObject({
      code: 'validation_error',
      details: { issues: [{ path: ['size'] }] },
    });
    expect([anonymous.status, initiator.status]).toEqual([401, 403]);
  });
});

function withoutMismatches(run: ReconciliationRun) {
  return reconciliationRunSummarySchema.omit({ discrepancies: true, unresolved: true }).parse(run);
}
