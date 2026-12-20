import { describe, expect, it } from 'vitest';
import {
  applyAttemptOutcome,
  applyInfo,
  applyOperatorAction,
  applyStatusQueryOutcome,
  checkOperatorAction,
  createTask,
  dueAction,
  operatorActions,
  startAttempt,
  statusOf,
  techStateOf,
  type OperatorAction,
  type OperatorActionKind,
  type TaskRules,
  type TechState,
} from '../../src/rules/index.js';
import { at, rejection, receipt, result, THRESHOLDS } from './fixtures.js';

const ctx = (now: Date, hasOpenQueueRecords = false) => ({
  now,
  thresholds: THRESHOLDS,
  hasOpenQueueRecords,
});

function act(task: TaskRules, action: OperatorAction, now: Date, hasOpenQueueRecords = false) {
  const outcome = applyOperatorAction(task, action, ctx(now, hasOpenQueueRecords));
  if (!outcome.ok) throw new Error(`Действие отвергнуто: ${outcome.reason}`);
  return outcome.decision;
}

function apply(task: TaskRules, info: Parameters<typeof applyInfo>[1]['info'], now: Date) {
  return applyInfo(task, { info, source: 'message', received: [] }, ctx(now)).task;
}

const fresh = () => createTask(at(0));
const samples: Record<TechState, TaskRules> = {
  awaiting_attempt: fresh(),
  stopped_format_error: applyAttemptOutcome(
    startAttempt(fresh(), ctx(at(0))).task,
    { outcome: { kind: 'format_error' }, received: [] },
    ctx(at(0)),
  ).task,
  awaiting_result: apply(fresh(), receipt(1), at(1)),
  result_received: apply(apply(fresh(), receipt(1), at(1)), result(2), at(2)),
  rejection_received: apply(fresh(), rejection(1), at(1)),
  closed_without_receipt: act(fresh(), { kind: 'consider_done', reason: 'Причина' }, at(5)).task,
  closed_with_receipt: act(
    apply(fresh(), receipt(1), at(1)),
    { kind: 'consider_done', reason: 'Причина' },
    at(5),
  ).task,
};

describe('доступность действий оператора (ADR-0016)', () => {
  it('образцы покрывают все семь технических состояний', () => {
    for (const [tech, task] of Object.entries(samples)) expect(techStateOf(task)).toBe(tech);
  });

  // Таблица спецификации: да / нет по техническим состояниям.
  const table: Record<Exclude<OperatorActionKind, 'resolve'>, Record<TechState, boolean>> = {
    retry_now: {
      awaiting_attempt: true,
      stopped_format_error: true,
      awaiting_result: false,
      result_received: false,
      rejection_received: false,
      closed_without_receipt: false,
      closed_with_receipt: false,
    },
    query_state: {
      awaiting_attempt: true,
      stopped_format_error: true,
      awaiting_result: true,
      result_received: true,
      rejection_received: true,
      closed_without_receipt: true,
      closed_with_receipt: true,
    },
    consider_done: {
      awaiting_attempt: true,
      stopped_format_error: true,
      awaiting_result: true,
      result_received: false,
      rejection_received: false,
      closed_without_receipt: false,
      closed_with_receipt: false,
    },
    resume: {
      awaiting_attempt: false,
      stopped_format_error: false,
      awaiting_result: false,
      result_received: false,
      rejection_received: false,
      closed_without_receipt: true,
      closed_with_receipt: true,
    },
  };

  const rows = (Object.keys(table) as Array<keyof typeof table>).flatMap((action) =>
    (Object.keys(table[action]) as TechState[]).map(
      (tech) => [action, tech, table[action][tech]] as const,
    ),
  );

  it.each(rows)('«%s» в «%s» → %s', (action, tech, available) => {
    const check = checkOperatorAction(samples[tech], action, { hasOpenQueueRecords: false });
    expect(check.available).toBe(available);
    if (available) expect(check.reason).toBeNull();
    else expect(check.reason).toEqual(expect.any(String));
  });

  it('«Отметить разобранным» — только когда на задании есть неразобранная запись очереди', () => {
    for (const task of Object.values(samples)) {
      expect(checkOperatorAction(task, 'resolve', { hasOpenQueueRecords: true }).available).toBe(
        true,
      );
      expect(checkOperatorAction(task, 'resolve', { hasOpenQueueRecords: false })).toEqual({
        action: 'resolve',
        available: false,
        reason:
          'Отмечать нечего. «Долго не доставляется», «Нет результата» и «Ошибка формата» снимаются сами, когда причина исчезает. Разбирать вручную нужно только противоречия, сведения после закрытия и расхождения.',
      });
    }
  });

  it.each([
    [
      'retry_now',
      'awaiting_result',
      'Исполнитель уже принял задание: ручной повтор ничего не ускорит и ничего нового не скажет. Чтобы узнать исход, нажмите «Запросить состояние».',
    ],
    ['retry_now', 'result_received', 'Результат уже получен — отправлять нечего.'],
    [
      'retry_now',
      'rejection_received',
      'Отклонённое задание повторно не отправляется: исправить его может только инициатор, создав исправленное задание.',
    ],
    [
      'retry_now',
      'closed_without_receipt',
      'Задание снято с контроля. Чтобы снова отправлять его, нажмите «Возобновить доставку».',
    ],
    [
      'consider_done',
      'result_received',
      'Задание уже выполнено: результат получен от исполнителя.',
    ],
    [
      'consider_done',
      'rejection_received',
      'Исполнитель отказал, дальше решает инициатор. Снимать с контроля нечего.',
    ],
    ['consider_done', 'closed_with_receipt', 'Задание уже закрыто без подтверждения.'],
    [
      'resume',
      'awaiting_attempt',
      'Возобновить можно только задание в статусе «Закрыто без подтверждения».',
    ],
  ] as const)('текст отказа: «%s» в «%s»', (action, tech, reason) => {
    expect(checkOperatorAction(samples[tech], action, { hasOpenQueueRecords: false }).reason).toBe(
      reason,
    );
  });

  it('список действий для карточки — все пять по порядку', () => {
    const list = operatorActions(samples.awaiting_result, { hasOpenQueueRecords: false });
    expect(list.map((a) => [a.action, a.available])).toEqual([
      ['retry_now', false],
      ['query_state', true],
      ['consider_done', true],
      ['resume', false],
      ['resolve', false],
    ]);
  });

  it('недопустимое действие отвергается с причиной и ничего не меняет', () => {
    expect(applyOperatorAction(samples.result_received, { kind: 'retry_now' }, ctx(at(9)))).toEqual(
      {
        ok: false,
        reason: 'Результат уже получен — отправлять нечего.',
      },
    );
  });
});

describe('«Повторить сейчас»', () => {
  it('после ошибки формата: остановка снята, попытка сейчас, версия меняется', () => {
    const decision = act(samples.stopped_format_error, { kind: 'retry_now' }, at(30));
    expect(techStateOf(decision.task)).toBe('awaiting_attempt');
    expect(decision.task.nextActionAt).toEqual(at(30));
    // «Ждёт попытки» — с создания, а не с ручного повтора (ADR-0016).
    expect(decision.task.techStateSince).toEqual(at(0));
    expect(decision.versionChanged).toBe(true);
    expect(startAttempt(decision.task, ctx(at(30))).trigger).toBe('retry_now');
  });

  it('сбрасывает паузу автоповторов; версия не меняется', () => {
    let task = fresh();
    let now = at(0);
    for (let i = 0; i < 4; i++) {
      task = applyAttemptOutcome(
        startAttempt(task, ctx(now)).task,
        { outcome: { kind: 'temporary_failure' }, received: [] },
        ctx(now),
      ).task;
      now = task.nextActionAt!;
    }
    expect(task.retryPauseSeconds).toBe(8 * 60);

    const decision = act(task, { kind: 'retry_now' }, at(10));
    expect(decision.versionChanged).toBe(false);
    expect(decision.task.nextActionAt).toEqual(at(10));

    const start = startAttempt(decision.task, ctx(at(10)));
    const failed = applyAttemptOutcome(
      start.task,
      { outcome: { kind: 'temporary_failure' }, received: [] },
      ctx(at(10)),
    ).task;
    expect(failed.nextActionAt).toEqual(at(11));
  });

  it('пока попытка в пути, второй не запускает: следующая уходит сразу после исхода текущей', () => {
    const start = startAttempt(fresh(), ctx(at(0)));
    const requested = act(start.task, { kind: 'retry_now' }, at(0.2)).task;
    expect(dueAction(requested)).toBe('attempt');

    const outcome = applyAttemptOutcome(
      requested,
      { outcome: { kind: 'temporary_failure' }, received: [] },
      ctx(at(0.5)),
    ).task;
    expect(outcome.nextActionAt).toEqual(at(0.5));
    expect(startAttempt(outcome, ctx(at(0.5))).trigger).toBe('retry_now');
  });

  it('пока попытка в пути, а она кончилась ошибкой формата: нажатие не теряется, следующая попытка сейчас (ADR-0020)', () => {
    const start = startAttempt(fresh(), ctx(at(0)));
    const requested = act(start.task, { kind: 'retry_now' }, at(0.2)).task;

    const decision = applyAttemptOutcome(
      requested,
      { outcome: { kind: 'format_error' }, received: [] },
      ctx(at(0.5)),
    );
    expect(techStateOf(decision.task)).toBe('awaiting_attempt');
    expect(decision.task.nextActionAt).toEqual(at(0.5));
    expect(startAttempt(decision.task, ctx(at(0.5))).trigger).toBe('retry_now');
  });
});

describe('«Считать выполненным» (ADR-0008)', () => {
  it('закрывает без подтверждения: попыток нет, первый запрос состояния через заданное время', () => {
    const decision = act(
      fresh(),
      { kind: 'consider_done', reason: 'Исполнитель недоступен' },
      at(20),
    );
    expect(statusOf(decision.task)).toBe('closed');
    expect(decision.task).toMatchObject({
      closed: true,
      everClosed: true,
      closedAt: at(20),
      closeReason: 'Исполнитель недоступен',
      nextActionAt: at(30),
    });
    expect(dueAction(decision.task)).toBe('status_query');
    expect(decision.versionChanged).toBe(true);
    expect(decision.initiatorEvents).toEqual([
      {
        kind: 'closed',
        text: [
          'Оператор закрыл задание без подтверждения исполнителя. Причина: «Исполнитель недоступен»',
        ],
        summary:
          'Оператор закрыл задание без подтверждения исполнителя. Причина: «Исполнитель недоступен»',
        reason: 'Исполнитель недоступен',
      },
    ]);
  });

  it('попытка, которая была в пути, после закрытия новой попытки не планирует', () => {
    const start = startAttempt(fresh(), ctx(at(0)));
    const closed = act(start.task, { kind: 'consider_done', reason: 'Причина' }, at(0.5)).task;
    const decision = applyAttemptOutcome(
      closed,
      { outcome: { kind: 'temporary_failure' }, received: [] },
      ctx(at(1)),
    );
    expect(dueAction(decision.task)).toBe('status_query');
    expect(decision.task.nextActionAt).toEqual(at(10.5));
  });
});

describe('«Возобновить доставку» (ADR-0016)', () => {
  it('без квитанции: «Передаётся», сразу попытка от имени возобновления, пороги заново', () => {
    let task = fresh();
    task = applyAttemptOutcome(
      startAttempt(task, ctx(at(0))).task,
      { outcome: { kind: 'temporary_failure' }, received: [] },
      ctx(at(0)),
    ).task;
    task = act(task, { kind: 'consider_done', reason: 'Причина' }, at(5)).task;

    const decision = act(task, { kind: 'resume' }, at(40));
    expect(statusOf(decision.task)).toBe('sending');
    expect(decision.task).toMatchObject({
      closed: false,
      everClosed: true,
      nextActionAt: at(40),
      techStateSince: at(40),
      failingSince: null,
      retryPauseSeconds: null,
    });
    expect(decision.versionChanged).toBe(true);
    expect(decision.initiatorEvents).toEqual([
      {
        kind: 'resumed',
        text: ['Оператор возобновил доставку задания'],
        summary: 'Оператор возобновил доставку задания',
      },
    ]);
    expect(startAttempt(decision.task, ctx(at(40))).trigger).toBe('resume');
  });

  it('с квитанцией: «Принято исполнителем», сразу запрос состояния', () => {
    const decision = act(samples.closed_with_receipt, { kind: 'resume' }, at(40));
    expect(statusOf(decision.task)).toBe('accepted');
    expect(decision.task.techStateSince).toEqual(at(40));
    expect(decision.task.nextActionAt).toEqual(at(40));
    expect(dueAction(decision.task)).toBe('status_query');

    const query = applyStatusQueryOutcome(
      decision.task,
      {
        outcome: { kind: 'info_received', info: receipt(1) },
        received: [receipt(1)],
        initiatedBy: 'system',
      },
      ctx(at(40)),
    );
    expect(query.task.nextActionAt).toEqual(at(50));
  });
});

describe('«Отметить разобранным» и «Запросить состояние»', () => {
  it('разбор записи меняет версию, но не поля задания', () => {
    const decision = act(samples.result_received, { kind: 'resolve' }, at(30), true);
    expect(decision.patch).toEqual({});
    expect(decision.versionChanged).toBe(true);
  });

  it('запрос состояния допустим всегда и сам задание не меняет: ответ применяет applyStatusQueryOutcome', () => {
    for (const task of Object.values(samples)) {
      const decision = act(task, { kind: 'query_state' }, at(30));
      expect(decision.patch).toEqual({});
      expect(decision.versionChanged).toBe(false);
    }
  });
});
