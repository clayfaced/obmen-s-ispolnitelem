import { describe, expect, it } from 'vitest';
import {
  alreadyResolved,
  applyInfo,
  createTask,
  type ExecutorInfo,
  type ExecutorOperation,
  reconcileOperation,
  reconcileTask,
  statusOf,
  type TaskRules,
} from '../../src/rules/index.js';
import { at, rejection, receipt, result, THRESHOLDS } from './fixtures.js';

const ctx = { now: at(60), thresholds: THRESHOLDS };

/** Задание, к которому по порядку применены сведения из сообщений, и всё полученное по нему. */
function taskAfter(...infos: ExecutorInfo[]): { task: TaskRules; received: ExecutorInfo[] } {
  let task = createTask(at(0));
  const received: ExecutorInfo[] = [];
  for (const info of infos) {
    task = applyInfo(task, { info, source: 'message', received }, { ...ctx, now: at(1) }).task;
    received.push(info);
  }
  return { task, received };
}

function closed({ task, received }: ReturnType<typeof taskAfter>) {
  return {
    task: {
      ...task,
      closed: true,
      everClosed: true,
      closedAt: at(20),
      closeReason: 'Ушло вручную',
    },
    received,
  };
}

const ours = {
  sending: () => taskAfter(),
  accepted: () => taskAfter(receipt(1)),
  done: () => taskAfter(receipt(1), result(2, 'ПП-0001')),
  rejected: () => taskAfter(rejection(1, 'Сумма выше лимита', 'amount_over_limit')),
  // Исполнитель принял задание, затем отказал.
  rejectedAfterReceipt: () =>
    taskAfter(receipt(1), rejection(2, 'Сумма выше лимита', 'amount_over_limit')),
  closedWithoutReceipt: () => closed(taskAfter()),
  closedWithReceipt: () => closed(taskAfter(receipt(1))),
};

const operation = (info: ExecutorInfo, executionCount = info.kind === 'result' ? 1 : 0) =>
  ({ info, executionCount }) satisfies ExecutorOperation;

const theirs = {
  none: null,
  accepted: operation(receipt(1)),
  executed: operation(result(2, 'ПП-0001')),
  executedOther: operation(result(2, 'ПП-0002')),
  rejected: operation(rejection(1, 'Получатель заблокирован')),
  // Отказ после квитанции: исполнитель принял операцию, а потом отказал.
  rejectedLater: operation(rejection(2, 'счёт получателя закрыт')),
};

describe('сверка задания с операцией исполнителя: категории (спецификация, «Сверка»)', () => {
  const cases: Array<[keyof typeof ours, keyof typeof theirs, string[]]> = [
    // у нас, у исполнителя, категории несовпадений (пусто — совпадает)
    ['sending', 'none', []],
    ['closedWithoutReceipt', 'none', []],
    ['rejected', 'none', []],
    ['done', 'executed', []],
    ['rejected', 'rejected', []],
    ['accepted', 'accepted', []],
    ['sending', 'accepted', ['applied']],
    ['sending', 'executed', ['applied']],
    ['accepted', 'executed', ['applied']],
    ['accepted', 'rejectedLater', ['applied']],
    ['closedWithoutReceipt', 'accepted', ['applied']],
    ['closedWithoutReceipt', 'executed', ['applied']],
    ['closedWithReceipt', 'executed', ['applied']],
    ['done', 'none', ['done_mismatch']],
    ['done', 'accepted', ['done_mismatch']],
    ['done', 'rejected', ['done_mismatch']],
    ['done', 'executedOther', ['done_mismatch']],
    ['rejected', 'executed', ['rejected_executed']],
    ['rejected', 'accepted', ['rejected_accepted']],
    ['rejectedAfterReceipt', 'accepted', ['rejected_accepted']],
    ['rejectedAfterReceipt', 'none', []],
    ['accepted', 'none', ['receipt_missing']],
    ['closedWithReceipt', 'none', ['receipt_missing']],
  ];

  it.each(cases)('у нас %s, у исполнителя %s → %j', (our, their, categories) => {
    const { task, received } = ours[our]();
    const found = reconcileTask(task, theirs[their], received, ctx);
    expect(found.items.map((item) => item.category)).toEqual(categories);
  });

  it('критические — только «у нас Отклонено, исполнитель исполнил» и «исполнено больше одного раза»', () => {
    const rejected = ours.rejected();
    const twice = ours.done();
    const critical = reconcileTask(rejected.task, theirs.executed, rejected.received, ctx).items;
    const doubled = reconcileTask(
      twice.task,
      operation(result(2, 'ПП-0001'), 2),
      twice.received,
      ctx,
    ).items;
    const usual = cases.flatMap(([our, their]) => {
      const { task, received } = ours[our]();
      return reconcileTask(task, theirs[their], received, ctx).items;
    });

    expect(critical.map((i) => [i.category, i.critical])).toEqual([['rejected_executed', true]]);
    expect(doubled.map((i) => [i.category, i.critical])).toEqual([['executed_twice', true]]);
    expect(usual.filter((i) => i.critical).map((i) => i.category)).toEqual(['rejected_executed']);
  });

  it('исполнено больше одного раза — отдельное расхождение рядом с применёнными сведениями', () => {
    const { task, received } = ours.accepted();

    const found = reconcileTask(task, operation(result(2, 'ПП-0003'), 3), received, ctx);

    expect(found.items.map((i) => i.category)).toEqual(['applied', 'executed_twice']);
    expect(found.decision?.verdict).toBe('applied');
  });
});

describe('сверка применяет сведения по общим правилам с источником «сверка»', () => {
  it('потерянный результат: задание «Выполнено» с отметкой «получено сверкой»', () => {
    const { task, received } = ours.accepted();

    const { decision, items } = reconcileTask(task, theirs.executed, received, ctx);

    expect(decision).not.toBeNull();
    expect(statusOf(decision!.task)).toBe('done');
    expect(decision!.task.infoSource).toBe('reconciliation');
    expect(decision!.versionChanged).toBe(true);
    expect(decision!.initiatorEvents.map((e) => e.kind)).toEqual(['result']);
    expect(decision!.queueRecords).toEqual([]);
    expect(items).toEqual([
      {
        category: 'applied',
        critical: false,
        fingerprint: null,
        summary: 'Получено сверкой · документ ПП-0001',
        description:
          'Исполнитель исполнил операцию (документ ПП-0001), а у нас результата не было. Результат применён: задание «Выполнено»',
      },
    ]);
  });

  it('закрытое задание: результат делает его «Выполнено» и ставит «Сведения после закрытия»', () => {
    const { task, received } = ours.closedWithoutReceipt();

    const { decision, items } = reconcileTask(task, theirs.executed, received, ctx);

    expect(statusOf(decision!.task)).toBe('done');
    expect(decision!.queueRecords).toEqual([
      expect.objectContaining({
        kind: 'after_close',
        summary: 'Возможна двойная выплата · документ ПП-0001',
        description: expect.stringContaining('(получено сверкой)') as string,
      }),
    ]);
    expect(items[0]?.description).toBe(
      'Исполнитель исполнил операцию (документ ПП-0001), а у нас результата не было. Результат применён: задание «Выполнено». Задание было закрыто: запись «Сведения после закрытия» в очереди',
    );
  });

  it('квитанция по закрытому заданию статус не меняет, но ставит «Сведения после закрытия»', () => {
    const { task, received } = ours.closedWithoutReceipt();

    const { decision, items } = reconcileTask(task, theirs.accepted, received, ctx);

    expect(statusOf(decision!.task)).toBe('closed');
    expect(decision!.queueRecords.map((r) => r.kind)).toEqual(['after_close']);
    expect(items[0]?.summary).toBe('Получено сверкой · квитанция');
  });

  it('несовпадающий итог сверка не применяет и записи «Противоречивые сведения» не создаёт', () => {
    const { task, received } = ours.done();

    const found = reconcileTask(task, theirs.rejected, received, ctx);

    expect(found.decision).toBeNull();
    expect(found.items.map((i) => i.category)).toEqual(['done_mismatch']);
  });

  it('совпадающие сведения задание не меняют', () => {
    const { task, received } = ours.done();

    expect(reconcileTask(task, theirs.executed, received, ctx)).toEqual({
      decision: null,
      items: [],
    });
  });
});

describe('сводка и описание расхождения: риск первым', () => {
  const summary = (our: keyof typeof ours, their: ExecutorOperation | null) => {
    const { task, received } = ours[our]();
    return reconcileTask(task, their, received, ctx).items.map((i) => i.summary);
  };

  it.each<[keyof typeof ours, ExecutorOperation | null, string]>([
    ['done', null, 'Выплата под сомнением · у исполнителя операции нет'],
    ['done', theirs.accepted, 'Выплата под сомнением · у исполнителя не исполнена'],
    [
      'done',
      theirs.rejected,
      'Выплата под сомнением · у исполнителя отказ: «Получатель заблокирован»',
    ],
    ['done', theirs.executedOther, 'Итог под сомнением · документы ПП-0001 и ПП-0002'],
    ['rejected', theirs.executed, 'Возможна двойная выплата · исполнено, документ ПП-0001'],
    ['rejected', theirs.accepted, 'Возможна двойная выплата · у исполнителя принято, не исполнено'],
    ['accepted', null, 'Выплаты не будет · у исполнителя операции нет'],
    ['done', operation(result(2, 'ПП-0001'), 2), 'Двойная выплата · исполнено 2 раза'],
    ['done', operation(result(2, 'ПП-0001'), 5), 'Двойная выплата · исполнено 5 раз'],
  ])('у нас %s → %s', (our, their, text) => {
    expect(summary(our, their)).toEqual([text]);
  });

  it('у нас «Отклонено», исполнитель исполнил: описание объясняет риск исправленного задания', () => {
    const { task, received } = ours.rejected();

    const [item] = reconcileTask(task, theirs.executed, received, ctx).items;

    expect(item?.description).toBe(
      'У нас «Отклонено» (отказ: «Сумма выше лимита»), а исполнитель операцию исполнил (документ ПП-0001). Инициатор мог создать исправленное задание: выплата пройдёт дважды',
    );
  });

  it('у нас «Отклонено», у исполнителя принято: не критическое, описание предупреждает о двойной выплате', () => {
    const { task, received } = ours.rejected();

    const [item] = reconcileTask(task, theirs.accepted, received, ctx).items;

    expect(item).toMatchObject({
      critical: false,
      description:
        'У нас «Отклонено» (отказ: «Сумма выше лимита»), а у исполнителя операция принята и не исполнена. Исполнитель может исполнить её позже, а инициатор мог создать исправленное задание: тогда выплата пройдёт дважды',
    });
  });
});

describe('отпечаток содержания расхождения: по нему повторная сверка узнаёт уже разобранное (ADR-0009)', () => {
  /** Отпечатки расхождений задания при сверке в момент `now`. */
  const fingerprints = (
    our: keyof typeof ours,
    their: ExecutorOperation | null,
    now = ctx.now,
  ): Array<string | null> => {
    const { task, received } = ours[our]();
    return reconcileTask(task, their, received, { ...ctx, now }).items.map((i) => i.fingerprint);
  };

  it('то же содержание через час — тот же отпечаток', () => {
    for (const [our, their] of [
      ['done', null],
      ['done', theirs.accepted],
      ['rejected', theirs.executed],
      ['rejected', theirs.accepted],
      ['accepted', null],
      ['done', operation(result(2, 'ПП-0001'), 2)],
    ] as const) {
      const first = fingerprints(our, their);

      expect(first.every((fingerprint) => typeof fingerprint === 'string')).toBe(true);
      expect(fingerprints(our, their, at(120))).toEqual(first);
    }
    expect(reconcileOperation(theirs.executed).map((i) => i.fingerprint)).toEqual(
      reconcileOperation(operation(result(2, 'ПП-0001'))).map((i) => i.fingerprint),
    );
  });

  it('изменилось состояние у исполнителя или у нас — другой отпечаток', () => {
    const all = [
      ...fingerprints('done', null),
      ...fingerprints('done', theirs.accepted),
      ...fingerprints('done', theirs.rejected),
      ...fingerprints('done', theirs.executedOther),
      ...fingerprints('done', operation(result(2, 'ПП-0003'))),
      ...fingerprints('rejected', theirs.executed),
      ...fingerprints('rejected', theirs.executedOther),
      // Принятая операция исполнилась — новое содержание: критическое расхождение.
      ...fingerprints('rejected', theirs.accepted),
      ...fingerprints('accepted', null),
      ...reconcileOperation(theirs.accepted).map((i) => i.fingerprint),
      ...reconcileOperation(theirs.executed).map((i) => i.fingerprint),
      ...reconcileOperation(theirs.rejected).map((i) => i.fingerprint),
    ];
    const twice = fingerprints('done', operation(result(2, 'ПП-0001'), 2));
    const thrice = fingerprints('done', operation(result(2, 'ПП-0001'), 3));

    expect(new Set(all).size).toBe(all.length);
    expect(twice).not.toEqual(thrice);
  });

  it('двойное исполнение — то же расхождение, применила сверка результат или он уже был', () => {
    const doubled = operation(result(2, 'ПП-0001'), 2);
    const accepted = ours.accepted();
    const done = ours.done();

    const withApplied = reconcileTask(accepted.task, doubled, accepted.received, ctx).items;
    const alone = reconcileTask(done.task, doubled, done.received, ctx).items;

    expect(withApplied.map((i) => [i.category, i.fingerprint === null])).toEqual([
      ['applied', true],
      ['executed_twice', false],
    ]);
    expect(withApplied[1]?.fingerprint).toBe(alone[0]?.fingerprint);
  });

  it('уже разобранное: категория «уже разобрано», без критичности, суть и отпечаток те же', () => {
    const { task, received } = ours.rejected();
    const [found] = reconcileTask(task, theirs.executed, received, ctx).items;

    expect(alreadyResolved(found!)).toEqual({
      category: 'already_resolved',
      critical: false,
      fingerprint: found!.fingerprint,
      summary: found!.summary,
      description: found!.description,
    });
  });
});

describe('операция исполнителя, которой нет у нас', () => {
  it.each<[ExecutorOperation, string[], string]>([
    [theirs.executed, ['unknown_operation'], 'Выплата без задания · документ ПП-0001'],
    [theirs.accepted, ['unknown_operation'], 'Операции нет у нас · принята исполнителем'],
    [theirs.rejected, ['unknown_operation'], 'Операции нет у нас · отклонена исполнителем'],
    [
      operation(result(2, 'ПП-0001'), 2),
      ['unknown_operation', 'executed_twice'],
      'Выплата без задания · документ ПП-0001',
    ],
  ])('%j → %j', (their, categories, text) => {
    const items = reconcileOperation(their);

    expect(items.map((i) => i.category)).toEqual(categories);
    expect(items[0]?.summary).toBe(text);
    expect(items[0]?.critical).toBe(false);
  });
});
