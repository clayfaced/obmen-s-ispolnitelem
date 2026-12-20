import { describe, expect, it } from 'vitest';
import {
  applyInfo,
  createTask,
  statusOf,
  techStateOf,
  type ExecutorInfo,
  type InfoSource,
  type TaskRules,
} from '../../src/rules/index.js';
import { at, rejection, receipt, result, THRESHOLDS } from './fixtures.js';

const ctx = (minutes: number) => ({ now: at(minutes), thresholds: THRESHOLDS });

/** Задание, к которому по порядку применены сведения; возвращает и всё полученное. */
function taskAfter(...infos: ExecutorInfo[]): { task: TaskRules; received: ExecutorInfo[] } {
  let task = createTask(at(0));
  const received: ExecutorInfo[] = [];
  for (const info of infos) {
    task = applyInfo(task, { info, source: 'message', received }, ctx(1)).task;
    received.push(info);
  }
  return { task, received };
}

function closed(task: TaskRules, reason = 'Исполнитель недоступен больше 20 минут'): TaskRules {
  return { ...task, closed: true, everClosed: true, closedAt: at(20), closeReason: reason };
}

describe('вердикт сведений исполнителя (ADR-0006)', () => {
  const cases: Array<[string, ExecutorInfo[], ExecutorInfo, string]> = [
    // название, полученное раньше, новые сведения, вердикт
    ['первая квитанция', [], receipt(1), 'applied'],
    ['результат без квитанции', [], result(2), 'applied'],
    ['результат после квитанции', [receipt(1)], result(2), 'applied'],
    ['отказ при регистрации', [], rejection(1), 'applied'],
    ['точный повтор квитанции', [receipt(1)], receipt(1), 'duplicate'],
    ['точный повтор результата', [receipt(1), result(2)], result(2), 'duplicate'],
    ['тот же результат с другим номером', [receipt(1), result(2)], result(3), 'duplicate'],
    ['задержанная квитанция после результата', [result(2)], receipt(1), 'stale'],
    ['квитанция с большим номером, шаг назад', [result(2)], receipt(3), 'stale'],
    ['вторая квитанция с другим номером', [receipt(1)], receipt(2), 'stale'],
    ['результат с тем же номером, что у квитанции', [receipt(1)], result(1), 'stale'],
    [
      'отказ после результата',
      [receipt(1), result(2)],
      rejection(3, 'выплата возвращена'),
      'contradiction',
    ],
    ['другой результат', [receipt(1), result(2)], result(3, 'ПП-0002'), 'contradiction'],
    ['результат после отказа', [rejection(1)], result(2), 'contradiction'],
  ];

  it.each(cases)('%s', (_name, before, info, verdict) => {
    const { task, received } = taskAfter(...before);
    const decision = applyInfo(task, { info, source: 'message', received }, ctx(10));
    expect(decision.verdict).toBe(verdict);
  });

  it.each<InfoSource>(['attempt', 'message', 'status_query', 'reconciliation'])(
    'источник «%s» проходит те же правила',
    (source) => {
      const { task, received } = taskAfter(receipt(1));
      expect(applyInfo(task, { info: result(2), source, received }, ctx(10)).verdict).toBe(
        'applied',
      );
      expect(applyInfo(task, { info: receipt(1), source, received }, ctx(10)).verdict).toBe(
        'duplicate',
      );
    },
  );
});

describe('применение сведений', () => {
  it('квитанция: «Принято исполнителем», первый запрос состояния через заданное время', () => {
    const decision = applyInfo(
      createTask(at(0)),
      { info: receipt(1), source: 'attempt', received: [] },
      ctx(2),
    );
    expect(statusOf(decision.task)).toBe('accepted');
    expect(decision.task).toMatchObject({
      infoSeq: 1,
      infoSource: 'attempt',
      receiptAt: at(2),
      techStateSince: at(2),
      nextActionAt: at(12),
      statusQueryIntervalSeconds: 600,
    });
    expect(decision.versionChanged).toBe(true);
    expect(decision.queueRecords).toEqual([]);
    expect(decision.initiatorEvents).toEqual([
      {
        kind: 'receipt',
        text: ['Исполнитель принял задание'],
        summary: 'Исполнитель принял задание',
      },
    ]);
  });

  it('результат: «Выполнено» с документом и временем исполнения, действий больше нет', () => {
    const { task, received } = taskAfter(receipt(1));
    const decision = applyInfo(
      task,
      { info: result(2, 'ПП-0007', at(9)), source: 'message', received },
      ctx(10),
    );
    expect(statusOf(decision.task)).toBe('done');
    expect(decision.task).toMatchObject({
      paymentDocument: 'ПП-0007',
      executedAt: at(9),
      nextActionAt: null,
      techStateSince: at(10),
    });
    expect(decision.initiatorEvents).toEqual([
      {
        kind: 'result',
        text: ['Выплата произведена: платёжный документ ПП-0007, исполнено ', { at: at(9) }],
        summary: 'Выплата произведена: платёжный документ ПП-0007',
      },
    ]);
  });

  it('отказ: «Отклонено» с кодом и текстом причины', () => {
    const decision = applyInfo(
      createTask(at(0)),
      {
        info: rejection(1, 'сумма выше лимита исполнителя', 'over_limit'),
        source: 'attempt',
        received: [],
      },
      ctx(1),
    );
    expect(statusOf(decision.task)).toBe('rejected');
    expect(decision.task).toMatchObject({
      rejectionCode: 'over_limit',
      rejectionText: 'сумма выше лимита исполнителя',
      nextActionAt: null,
    });
    expect(decision.initiatorEvents).toEqual([
      {
        kind: 'rejection',
        text: ['Исполнитель отказал: сумма выше лимита исполнителя'],
        summary: 'Исполнитель отказал: сумма выше лимита исполнителя',
      },
    ]);
  });

  it('отказ: причина исполнителя после двоеточия — со строчной буквы (F52), в самом задании — как пришла', () => {
    const decision = applyInfo(
      createTask(at(0)),
      {
        info: rejection(1, 'Сумма выше лимита исполнителя', 'over_limit'),
        source: 'attempt',
        received: [],
      },
      ctx(1),
    );
    expect(decision.task.rejectionText).toBe('Сумма выше лимита исполнителя');
    expect(decision.initiatorEvents).toEqual([
      {
        kind: 'rejection',
        text: ['Исполнитель отказал: сумма выше лимита исполнителя'],
        summary: 'Исполнитель отказал: сумма выше лимита исполнителя',
      },
    ]);
  });

  it('повтор и устаревшие сведения ничего не меняют, версия та же', () => {
    const { task, received } = taskAfter(receipt(1), result(2));
    for (const info of [receipt(1), result(2)]) {
      const decision = applyInfo(task, { info, source: 'message', received }, ctx(30));
      expect(decision.task).toEqual(task);
      expect(decision.patch).toEqual({});
      expect(decision.versionChanged).toBe(false);
      expect(decision.queueRecords).toEqual([]);
      expect(decision.initiatorEvents).toEqual([]);
    }
  });

  it('противоречие: задание сохраняет первый итог и получает запись «Противоречивые сведения»', () => {
    const { task, received } = taskAfter(receipt(1), result(2, 'ПП-0001'));
    const decision = applyInfo(
      task,
      { info: rejection(3, 'выплата возвращена'), source: 'message', received },
      ctx(30),
    );
    expect(decision.verdict).toBe('contradiction');
    expect(statusOf(decision.task)).toBe('done');
    expect(decision.task.paymentDocument).toBe('ПП-0001');
    expect(decision.queueRecords).toEqual([
      {
        kind: 'contradiction',
        summary: 'Выплата могла не пройти · отказ: выплата возвращена',
        description:
          'Итог уже был: результат ПП-0001. Исполнитель сообщил другой: отказ: выплата возвращена (сообщение исполнителя). Задание сохранило первый итог',
      },
    ]);
    expect(decision.versionChanged).toBe(true);
  });

  it.each<[string, ExecutorInfo[], ExecutorInfo, string]>([
    // первый итог, второй итог, сводка: сначала риск, потом факт
    [
      'два разных результата',
      [receipt(1), result(2, 'ПП-0001')],
      result(3, 'ПП-0002'),
      'Возможна двойная выплата · документы ПП-0001 и ПП-0002',
    ],
    [
      'отказ после результата',
      [receipt(1), result(2, 'ПП-0001')],
      rejection(3, 'выплата возвращена'),
      'Выплата могла не пройти · отказ: выплата возвращена',
    ],
    [
      'результат после отказа',
      [rejection(1)],
      result(2, 'ПП-0002'),
      'Возможна двойная выплата · документ ПП-0002 после отказа',
    ],
  ])('сводка противоречия начинается с риска: %s', (_name, before, info, summary) => {
    const { task, received } = taskAfter(...before);
    const decision = applyInfo(task, { info, source: 'status_query', received }, ctx(30));
    expect(decision.queueRecords.map((record) => record.summary)).toEqual([summary]);
  });

  it('противоречие из сверки записи не создаёт: сверка покажет расхождение', () => {
    const { task, received } = taskAfter(receipt(1), result(2));
    const decision = applyInfo(
      task,
      { info: rejection(3, 'выплата возвращена'), source: 'reconciliation', received },
      ctx(30),
    );
    expect(decision.verdict).toBe('contradiction');
    expect(decision.queueRecords).toEqual([]);
    expect(decision.versionChanged).toBe(false);
  });
});

describe('сведения по закрытому заданию (ADR-0016)', () => {
  it('квитанция статус не меняет и создаёт «Сведения после закрытия»', () => {
    const task = closed(createTask(at(0)));
    const decision = applyInfo(
      task,
      { info: receipt(1), source: 'message', received: [] },
      ctx(25),
    );
    expect(decision.verdict).toBe('applied');
    expect(statusOf(decision.task)).toBe('closed');
    expect(techStateOf(decision.task)).toBe('closed_with_receipt');
    expect(decision.task.nextActionAt).toEqual(at(35));
    expect(decision.queueRecords).toEqual([
      {
        kind: 'after_close',
        summary: 'Возможна двойная выплата · квитанция',
        description:
          'Задание закрыто оператором («Исполнитель недоступен больше 20 минут»), а исполнитель после этого принял задание: выплата ещё может пройти. Если её уже провели другим путём, она пройдёт дважды (сообщение исполнителя)',
      },
    ]);
    expect(decision.initiatorEvents).toEqual([
      {
        kind: 'receipt',
        text: ['Исполнитель принял задание уже после закрытия. Результата пока нет'],
        summary: 'Исполнитель принял задание уже после закрытия. Результата пока нет',
      },
    ]);
    expect(decision.versionChanged).toBe(true);
  });

  it('результат делает задание «Выполнено» и предупреждает о двойной выплате', () => {
    const decision = applyInfo(
      closed(createTask(at(0))),
      { info: result(2, 'ПП-0003'), source: 'status_query', received: [] },
      ctx(30),
    );
    expect(statusOf(decision.task)).toBe('done');
    expect(decision.task.closed).toBe(true);
    expect(decision.queueRecords).toEqual([
      {
        kind: 'after_close',
        summary: 'Возможна двойная выплата · документ ПП-0003',
        description:
          'Задание закрыто оператором («Исполнитель недоступен больше 20 минут»), а исполнитель после этого провёл выплату (ПП-0003). Если её уже провели другим путём, выплата прошла дважды (запрос состояния)',
      },
    ]);
    expect(decision.initiatorEvents).toEqual([
      {
        kind: 'result',
        text: [
          'Выплата произведена: платёжный документ ПП-0003, исполнено ',
          { at: at(5) },
          ' — уже после закрытия оператором',
        ],
        summary: 'Выплата произведена: платёжный документ ПП-0003 — уже после закрытия оператором',
      },
    ]);
  });

  it('отказ делает задание «Отклонено» и предупреждает о двойной выплате: инициатор создаст исправленное задание', () => {
    const decision = applyInfo(
      closed(createTask(at(0))),
      { info: rejection(1), source: 'reconciliation', received: [] },
      ctx(30),
    );
    expect(statusOf(decision.task)).toBe('rejected');
    expect(decision.queueRecords).toEqual([
      {
        kind: 'after_close',
        summary: 'Возможна двойная выплата · отказ после закрытия',
        description:
          'Задание закрыто оператором («Исполнитель недоступен больше 20 минут»), а исполнитель после этого отказал: получатель заблокирован. Инициатор создаст исправленное задание: если выплату уже провели другим путём, она пройдёт дважды (получено сверкой)',
      },
    ]);
  });
});
