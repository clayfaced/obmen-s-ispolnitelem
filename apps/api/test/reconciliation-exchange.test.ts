import { randomUUID } from 'node:crypto';
import {
  auditListSchema,
  operatorQueueSchema,
  type ReconciliationCategory,
  type ReconciliationRun,
  type TaskStatus,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ImportedOperation } from './support/emulator-console.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { DEMO_LOGINS } from './support/session.js';
import { insertTask } from './support/task-seeds.js';
import { UNTIL } from './support/wait.js';

/** Задание проверки: номер и ключ операции. */
interface Seeded {
  number: number;
  key: string;
}

/**
 * Уровень 3 (ADR-0022): сверка по всем категориям на стенде с фоновым процессом и настоящим
 * эмулятором. Обычные случаи получаются обменом и сбоями пульта: потерянный результат —
 * «неразбираемое сообщение», двойное исполнение — «без защиты от повторов». Редкие состояния
 * (у нас «Отклонено», а исполнитель исполнил или принял; у нас «Выполнено», а операции нет) задаются
 * заданием прямо в БД и импортом операции в эмулятор.
 */
describe('Сверка с исполнителем по всем категориям', () => {
  let stand: ExchangeStand;
  let periodFrom: string;
  let seeded = 0;
  /** Задания и операции проверки по случаям. */
  const cases = {} as Record<
    | 'matched'
    | 'lostResult'
    | 'closedLostResult'
    | 'executedTwice'
    | 'rejectedExecuted'
    | 'rejectedAccepted'
    | 'doneWithoutOperation'
    | 'doneNotExecuted'
    | 'receiptWithoutOperation'
    | 'closedWithoutOperation',
    Seeded
  >;
  let foreignKey: string;
  let run: ReconciliationRun;

  beforeAll(async () => {
    // Первый запрос состояния после квитанции — через 10 минут: потерянный результат найдёт
    // только сверка. Фоновый процесс запускается после сбоев: первая попытка уйдёт позже них.
    stand = await startExchangeStand({
      workers: 0,
      env: { FIRST_STATUS_QUERY_AFTER_SECONDS: '600' },
    });
    periodFrom = new Date(Date.now() - 1000).toISOString();

    const live = async () => {
      const created = await stand.createTask();
      return { number: created.number, key: await stand.operationKey(created.number) };
    };
    cases.matched = await live();
    cases.lostResult = await live();
    cases.closedLostResult = await live();
    cases.executedTwice = await live();
    for (const { key } of [cases.lostResult, cases.closedLostResult]) {
      // Квитанция и результат уходят без порядка (ADR-0006): испорчены оба.
      await stand.emulatorConsole.enableFault({
        kind: 'garbled_message',
        operationKey: key,
        count: 2,
      });
    }
    // Ответы на попытки теряются, сообщения испорчены — приложение повторяет попытку, а
    // исполнитель без защиты от повторов исполняет уже исполненную операцию ещё раз. Повтор
    // до исполнения операцию не исполняет: ответы теряются, пока счётчик не станет 2.
    const twice = cases.executedTwice.key;
    await stand.emulatorConsole.enableFault({ kind: 'response_lost', operationKey: twice });
    await stand.emulatorConsole.enableFault({ kind: 'garbled_message', operationKey: twice });
    await stand.emulatorConsole.enableFault({
      kind: 'no_idempotency',
      operationKey: twice,
      count: 1,
    });

    cases.rejectedExecuted = await seed('rejected');
    cases.rejectedAccepted = await seed('rejected');
    cases.doneWithoutOperation = await seed('done');
    cases.doneNotExecuted = await seed('done');
    cases.receiptWithoutOperation = await seed('accepted');
    cases.closedWithoutOperation = await seed('closed');
    foreignKey = randomUUID();
    await stand.emulatorConsole.importOperations([
      operation(cases.rejectedExecuted.key, 'executed'),
      operation(cases.rejectedAccepted.key, 'accepted'),
      operation(cases.doneNotExecuted.key, 'accepted'),
      operation(foreignKey, 'executed'),
    ]);

    await stand.startWorker();

    await vi.waitFor(async () => {
      expect((await stand.card(cases.matched.number)).status).toBe('done');
      // Результат исполнен и доставлен испорченным: приложение знает только квитанцию.
      for (const { number, key } of [cases.lostResult, cases.closedLostResult]) {
        const executed = await stand.emulatorOperation(key);
        expect(executed?.state).toBe('executed');
        expect(executed?.messages.every((m) => m.deliveredAt !== null)).toBe(true);
        expect((await stand.operatorCard(number)).status).toBe('accepted');
      }
      expect((await stand.emulatorOperation(twice))?.executionCount).toBe(2);
    }, UNTIL);
    await stand.emulatorConsole.disableFaults();
    // Следующий повтор получает ответ: приложение знает квитанцию или уже результат.
    await vi.waitFor(async () => {
      expect(['accepted', 'done']).toContain(
        (await stand.operatorCard(cases.executedTwice.number)).status,
      );
    }, UNTIL);

    // Оператор закрыл задание, не дождавшись результата.
    const closed = await stand.operatorAction(cases.closedLostResult.number, 'consider-done', {
      reason: 'Выплату подтвердили по телефону',
    });
    expect(closed.status).toBe(200);

    run = await reconcile();
  });

  afterAll(async () => {
    await stand?.close();
  });

  /** Задание прямо в БД со сведениями, но без срока следующего действия: обмена по нему нет. */
  async function seed(state: TaskStatus): Promise<Seeded> {
    const now = new Date().toISOString();
    const number = await insertTask(stand.db, {
      initiator: DEMO_LOGINS.initiator,
      recipientCode: 'RCP-004',
      amountKopecks: 300_00 + seeded++,
      state,
      createdAt: now,
      updatedAt: now,
      rules: { nextActionAt: null },
    });
    return { number, key: await stand.operationKey(number) };
  }

  function operation(key: string, state: 'executed' | 'accepted'): ImportedOperation {
    const common = {
      operationKey: key,
      recipient: { code: 'RCP-004', name: 'Получатель проверки' },
      amountKopecks: 300_00,
      purpose: 'Оплата по договору',
      registeredAt: new Date().toISOString(),
      attempts: [] as [],
    };
    return state === 'executed'
      ? {
          ...common,
          state,
          result: { paymentDocumentNumber: `9${seeded++}0001`, executedAt: common.registeredAt },
        }
      : { ...common, state, executeAt: null };
  }

  const reconcile = () =>
    stand.reconcile({ from: periodFrom, to: new Date(Date.now() + 1000).toISOString() });

  const categoriesOf = (target: ReconciliationRun, key: string) =>
    target.mismatches.filter((m) => m.operationKey === key).map((m) => [m.category, m.critical]);

  it('итог по категориям: каждое задание и каждая операция исполнителя на своём месте', () => {
    // Двойное исполнение: если ответ на попытку принёс только квитанцию, приложение не знало
    // результата — тогда сверка ещё и применила результат. Что знало приложение, видно
    // по снимку задания в запуске.
    const twice = run.mismatches.find((m) => m.operationKey === cases.executedTwice.key);
    const twiceApplied = twice?.ours?.status === 'accepted';

    const expected: Record<ReconciliationCategory, number> = {
      match: 2,
      applied: 2 + (twiceApplied ? 1 : 0),
      done_mismatch: 2,
      rejected_executed: 1,
      rejected_accepted: 1,
      receipt_missing: 1,
      unknown_operation: 1,
      executed_twice: 1,
      already_resolved: 0,
    };
    expect(run).toMatchObject({ state: 'completed', taskCount: 10, operationCount: 8 });
    expect(run.totals).toEqual(expected);

    expect(categoriesOf(run, cases.matched.key)).toEqual([]);
    expect(categoriesOf(run, cases.closedWithoutOperation.key)).toEqual([]);
    expect(categoriesOf(run, cases.lostResult.key)).toEqual([['applied', false]]);
    expect(categoriesOf(run, cases.closedLostResult.key)).toEqual([['applied', false]]);
    expect(categoriesOf(run, cases.executedTwice.key)).toEqual([
      ...(twiceApplied ? [['applied', false]] : []),
      ['executed_twice', true],
    ]);
    expect(categoriesOf(run, cases.rejectedExecuted.key)).toEqual([['rejected_executed', true]]);
    expect(categoriesOf(run, cases.rejectedAccepted.key)).toEqual([['rejected_accepted', false]]);
    expect(categoriesOf(run, cases.doneWithoutOperation.key)).toEqual([['done_mismatch', false]]);
    expect(categoriesOf(run, cases.doneNotExecuted.key)).toEqual([['done_mismatch', false]]);
    expect(categoriesOf(run, cases.receiptWithoutOperation.key)).toEqual([
      ['receipt_missing', false],
    ]);
    expect(categoriesOf(run, foreignKey)).toEqual([['unknown_operation', false]]);
    // Критические — первыми.
    expect(run.mismatches.slice(0, 2).every((m) => m.critical)).toBe(true);
  });

  it('потерянный результат: задание «Выполнено» с отметкой «получено сверкой», исполнитель не исполнил операцию снова', async () => {
    const { number, key } = cases.lostResult;

    const card = await stand.operatorCard(number);
    const initiatorCard = await stand.card(number);
    const executed = await stand.emulatorOperation(key);

    expect(card).toMatchObject({
      status: 'done',
      infoSource: 'reconciliation',
      infoSourceLabel: 'получено сверкой',
      result: { paymentDocument: executed?.result?.paymentDocumentNumber },
    });
    expect(card.queueRecords).toEqual([]);
    expect(
      card.journal.flatMap((entry) =>
        entry.type === 'info' && entry.source === 'reconciliation'
          ? [[entry.kind, entry.verdict, entry.sourceLabel]]
          : [],
      ),
    ).toEqual([['result', 'applied', 'получено сверкой']]);
    expect(initiatorCard.status).toBe('done');
    expect(executed?.executionCount).toBe(1);
    const mismatch = run.mismatches.find((m) => m.operationKey === key);
    expect(mismatch).toMatchObject({
      taskNumber: number,
      ours: { status: 'accepted', result: null },
      theirs: { state: 'executed', executionCount: 1 },
    });
  });

  it('закрытое задание: сверка делает его «Выполнено» и ставит «Сведения после закрытия»', async () => {
    const card = await stand.operatorCard(cases.closedLostResult.number);

    expect(card.status).toBe('done');
    expect(card.queueRecords).toEqual([
      expect.objectContaining({
        kind: 'after_close',
        summary: `Возможна двойная выплата · документ ${card.result?.paymentDocument}`,
        description: expect.stringContaining('(получено сверкой)') as string,
      }),
    ]);
  });

  it('у нас «Отклонено», у исполнителя принято: расхождение с предупреждением о двойной выплате, задание не меняется', async () => {
    const { number, key } = cases.rejectedAccepted;
    const mismatch = run.mismatches.find((m) => m.operationKey === key);

    const card = await stand.operatorCard(number);
    const initiatorCard = await stand.card(number);
    const theirs = await stand.emulatorOperation(key);

    expect(mismatch).toMatchObject({
      critical: false,
      categoryLabel: '«Отклонено», а исполнитель принял',
      ours: { status: 'rejected' },
      theirs: { state: 'accepted', executionCount: 0 },
    });
    expect(card).toMatchObject({ status: 'rejected', rejection: mismatch?.ours?.rejection });
    expect(card.journal.filter((entry) => entry.type === 'info')).toEqual([]);
    expect(card.queueRecords).toEqual([
      expect.objectContaining({
        kind: 'discrepancy',
        critical: false,
        summary: 'Возможна двойная выплата · у исполнителя принято, не исполнено',
        reconciliationRun: expect.objectContaining({ id: run.id }) as unknown,
      }),
    ]);
    expect(initiatorCard.status).toBe('rejected');
    expect(theirs).toMatchObject({ state: 'accepted', executionCount: 0 });
  });

  it('в журнале: результат, применённый сверкой, — от Системы со ссылкой на запуск; запуск — от оператора', async () => {
    const journal = auditListSchema.parse(
      (
        await http(stand.api.app)
          .get('/api/operator/audit?kind=result,reconciliation&size=100')
          .set('Cookie', stand.operator)
      ).body,
    ).items;

    const applied = journal.filter(
      (entry) => entry.kind === 'result' && entry.taskNumber === cases.lostResult.number,
    );
    expect(applied.map((entry) => [entry.actor, entry.reconciliationRunId])).toEqual([
      [null, run.id],
    ]);
    const runEntries = journal.filter(
      (entry) => entry.object === 'reconciliation_run' && entry.reconciliationRunId === run.id,
    );
    expect(runEntries.map((entry) => entry.actor?.name)).toEqual(['Олег Миронов', 'Олег Миронов']);
  });

  it('повторная сверка: применённое уже совпадает, задания не меняются', async () => {
    const versions = await Promise.all(
      [cases.lostResult, cases.closedLostResult].map(
        async ({ number }) => (await stand.operatorCard(number)).version,
      ),
    );

    const again = await reconcile();

    expect(again.totals?.applied).toBe(0);
    expect(categoriesOf(again, cases.lostResult.key)).toEqual([]);
    expect(categoriesOf(again, cases.rejectedExecuted.key)).toEqual([['rejected_executed', true]]);
    expect(
      await Promise.all(
        [cases.lostResult, cases.closedLostResult].map(
          async ({ number }) => (await stand.operatorCard(number)).version,
        ),
      ),
    ).toEqual(versions);
  });

  it('разобранное расхождение повторная сверка не поднимает: «уже разобрано», записи в очереди нет', async () => {
    const card = await stand.operatorCard(cases.rejectedExecuted.number);
    const [critical] = card.queueRecords;
    expect(critical).toMatchObject({ kind: 'discrepancy', critical: true });
    await resolve(critical!.id, {
      version: card.version,
      comment: 'Выплату вернули, инициатор предупреждён',
    });
    const foreign = run.mismatches.find((m) => m.operationKey === foreignKey)?.record;
    await resolve(foreign!.id, { comment: 'Операция исполнителя из другой системы' });
    const version = (await stand.operatorCard(cases.rejectedExecuted.number)).version;

    const again = await reconcile();

    expect(categoriesOf(again, cases.rejectedExecuted.key)).toEqual([['already_resolved', false]]);
    expect(categoriesOf(again, foreignKey)).toEqual([['already_resolved', false]]);
    expect(again.totals?.already_resolved).toBe(2);
    const after = await stand.operatorCard(cases.rejectedExecuted.number);
    expect(after.queueRecords).toEqual([]);
    expect(after.version).toBe(version);
    const queued = await discrepancyRecords();
    expect(queued.get(cases.rejectedExecuted.key)).toBeUndefined();
    expect(queued.get(foreignKey)).toBeUndefined();
    // Неразобранные расхождения в очереди по одному разу, сколько бы сверок их ни нашли.
    for (const { key } of [cases.doneNotExecuted, cases.receiptWithoutOperation]) {
      expect(queued.get(key)).toHaveLength(1);
    }
  });

  it('состояние у исполнителя изменилось после разбора — расхождение снова в очереди', async () => {
    const { number, key } = cases.doneWithoutOperation;
    const card = await stand.operatorCard(number);
    await resolve(card.queueRecords[0]!.id, {
      version: card.version,
      comment: 'Подтверждено банком',
    });
    expect(categoriesOf(await reconcile(), key)).toEqual([['already_resolved', false]]);

    // Операция появилась у исполнителя — отклонённой.
    await stand.emulatorConsole.importOperations([rejectedOperation(key)]);
    const changed = await reconcile();

    expect(categoriesOf(changed, key)).toEqual([['done_mismatch', false]]);
    const after = await stand.operatorCard(number);
    expect(after.queueRecords).toEqual([
      expect.objectContaining({
        kind: 'discrepancy',
        summary: 'Выплата под сомнением · у исполнителя отказ: «Получатель заблокирован»',
        reconciliationRun: expect.objectContaining({ id: changed.id }) as unknown,
      }),
    ]);
    expect((await discrepancyRecords()).get(key)).toEqual([after.queueRecords[0]!.id]);
  });

  function rejectedOperation(key: string): ImportedOperation {
    return {
      operationKey: key,
      recipient: { code: 'RCP-004', name: 'Получатель проверки' },
      amountKopecks: 300_00,
      purpose: 'Оплата по договору',
      registeredAt: new Date().toISOString(),
      attempts: [],
      state: 'rejected',
      rejection: { code: 'recipient_blocked', message: 'Получатель заблокирован' },
    };
  }

  async function resolve(recordId: string, body: object): Promise<void> {
    const response = await http(stand.api.app)
      .post(`/api/operator/queue-records/${recordId}/resolve`)
      .set('Cookie', stand.operator)
      .send(body);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
  }

  /** Открытые записи «Расхождение по сверке» в очереди по ключу операции. */
  async function discrepancyRecords(): Promise<Map<string, string[]>> {
    const response = await http(stand.api.app)
      .get('/api/operator/queue')
      .set('Cookie', stand.operator);
    const group = operatorQueueSchema
      .parse(response.body)
      .groups.find((candidate) => candidate.reason === 'discrepancy');
    return new Map(
      (group?.items ?? []).map((item) => [item.operationKey, item.records.map((r) => r.id)]),
    );
  }
});
