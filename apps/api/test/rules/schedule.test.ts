import { describe, expect, it } from 'vitest';
import {
  applyAttemptOutcome,
  applyInfo,
  applyStatusQueryOutcome,
  createTask,
  dropNextAction,
  dueAction,
  startAttempt,
  statusOf,
  techStateOf,
  type AttemptOutcome,
  type TaskRules,
} from '../../src/rules/index.js';
import { at, receipt, result, THRESHOLDS } from './fixtures.js';

const ctx = (now: Date) => ({ now, thresholds: THRESHOLDS });
const minutesBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 60_000;

/** Попытка в три шага: захват, вызов исполнителя, запись исхода. */
function attempt(task: TaskRules, now: Date, outcome: AttemptOutcome) {
  const start = startAttempt(task, ctx(now));
  const decision = applyAttemptOutcome(start.task, { outcome, received: [] }, ctx(now));
  return { start, decision };
}

function accepted(now: Date): TaskRules {
  return applyInfo(
    createTask(at(0)),
    { info: receipt(1), source: 'attempt', received: [] },
    ctx(now),
  ).task;
}

function closed(task: TaskRules, now: Date): TaskRules {
  return {
    ...task,
    closed: true,
    everClosed: true,
    closedAt: now,
    closeReason: 'Исполнитель недоступен',
    nextActionAt: new Date(now.getTime() + THRESHOLDS.firstStatusQueryAfterSeconds * 1000),
    statusQueryIntervalSeconds: THRESHOLDS.firstStatusQueryAfterSeconds,
  };
}

describe('следующее действие вытекает из технического состояния', () => {
  it.each([
    ['ждёт попытки', createTask(at(0)), 'attempt'],
    ['ошибка формата', { ...createTask(at(0)), formatStopped: true }, null],
    ['ждёт результата', accepted(at(0)), 'status_query'],
    ['снято с контроля без квитанции', closed(createTask(at(0)), at(5)), 'status_query'],
    ['снято с контроля с квитанцией', closed(accepted(at(0)), at(5)), 'status_query'],
    [
      'снято с контроля после окончательного «такой операции нет»',
      { ...closed(createTask(at(0)), at(5)), notFoundFinalAt: at(6), nextActionAt: null },
      null,
    ],
    ['результат получен', { ...createTask(at(0)), infoKind: 'result' as const }, null],
    ['отказ получен', { ...createTask(at(0)), infoKind: 'rejection' as const }, null],
  ])('%s → %s', (_name, task, action) => {
    expect(dueAction(task)).toBe(action);
  });

  it('срок наступил, а действия по техническому состоянию нет: срок снимается, версия не меняется', () => {
    const stale = { ...createTask(at(0)), formatStopped: true, nextActionAt: at(1) };
    const decision = dropNextAction(stale, ctx(at(2)));
    expect(decision.patch).toEqual({ nextActionAt: null });
    expect(decision.versionChanged).toBe(false);
    expect(() => dropNextAction(createTask(at(0)), ctx(at(2)))).toThrow();
  });
});

describe('попытка', () => {
  it('захват записывает срок действия попытки до отправки и не меняет версию', () => {
    const start = startAttempt(createTask(at(0)), ctx(at(0)));
    expect(start.trigger).toBe('system');
    expect(start.expiresAt).toEqual(at(3));
    expect(start.patch).toEqual({ lastAttemptExpiresAt: at(3) });
    expect(start.versionChanged).toBe(false);
  });

  it('автоповторы: пауза удваивается от минимума до потолка, версия не меняется', () => {
    let task = createTask(at(0));
    let now = at(0);
    const pauses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const { decision } = attempt(task, now, { kind: 'temporary_failure' });
      expect(decision.versionChanged).toBe(false);
      task = decision.task;
      pauses.push(minutesBetween(now, task.nextActionAt!));
      now = task.nextActionAt!;
    }
    expect(pauses).toEqual([1, 2, 4, 8, 16, 16, 16]);
    expect(task.failingSince).toEqual(at(0));
    expect(techStateOf(task)).toBe('awaiting_attempt');
    expect(task.techStateSince).toEqual(at(0));
  });

  it.each<AttemptOutcome['kind']>(['attempt_expired', 'unparsed', 'temporary_failure'])(
    '«%s» — временный сбой',
    (kind) => {
      const { decision } = attempt(createTask(at(0)), at(0), { kind } as AttemptOutcome);
      expect(decision.task.nextActionAt).toEqual(at(1));
      expect(decision.task.failingSince).toEqual(at(0));
    },
  );

  it('ошибка формата останавливает автоповторы до ручного повтора', () => {
    const { decision } = attempt(createTask(at(0)), at(0), { kind: 'format_error' });
    expect(techStateOf(decision.task)).toBe('stopped_format_error');
    expect(decision.task.nextActionAt).toBeNull();
    expect(dueAction(decision.task)).toBeNull();
    expect(decision.versionChanged).toBe(true);
  });

  it('квитанция в ответе на попытку: серия сбоев закончилась, первый запрос состояния через заданное время', () => {
    const failed = attempt(createTask(at(0)), at(0), { kind: 'temporary_failure' }).decision.task;
    const { decision } = attempt(failed, at(1), { kind: 'receipt', info: receipt(1) });
    expect(decision.verdict).toBe('applied');
    expect(statusOf(decision.task)).toBe('accepted');
    expect(decision.task).toMatchObject({
      failingSince: null,
      retryPauseSeconds: null,
      nextActionAt: at(11),
    });
  });

  it('квитанция с результатом: задание сразу «Выполнено»', () => {
    const { decision } = attempt(createTask(at(0)), at(0), {
      kind: 'receipt',
      info: result(2, 'ПП-0001', at(0)),
    });
    expect(statusOf(decision.task)).toBe('done');
    expect(dueAction(decision.task)).toBeNull();
  });

  it('закрытое во время попытки задание новой попытки не получает', () => {
    const start = startAttempt(createTask(at(0)), ctx(at(0)));
    const closedMeanwhile = closed(start.task, at(0.5));
    const decision = applyAttemptOutcome(
      closedMeanwhile,
      { outcome: { kind: 'temporary_failure' }, received: [] },
      ctx(at(1)),
    );
    expect(decision.task.nextActionAt).toEqual(closedMeanwhile.nextActionAt);
    expect(dueAction(decision.task)).toBe('status_query');
  });
});

describe('запрос состояния', () => {
  it('первый через заданное время после квитанции, дальше интервал удваивается до потолка', () => {
    let task = accepted(at(0));
    expect(task.nextActionAt).toEqual(at(10));
    const queries: number[] = [];
    for (let i = 0; i < 6; i++) {
      const now = task.nextActionAt!;
      queries.push(minutesBetween(at(0), now));
      const decision = applyStatusQueryOutcome(
        task,
        {
          outcome:
            i % 2 ? { kind: 'temporary_failure' } : { kind: 'info_received', info: receipt(1) },
          received: [receipt(1)],
          initiatedBy: 'system',
        },
        ctx(now),
      );
      expect(decision.versionChanged).toBe(false);
      task = decision.task;
    }
    expect(queries).toEqual([10, 30, 70, 130, 190, 250]);
  });

  it('первый запрос закрытого задания — через заданное время после закрытия', () => {
    const task = closed(createTask(at(0)), at(20));
    expect(task.nextActionAt).toEqual(at(30));
  });

  it('запрос оператора без новых сведений расписание не меняет', () => {
    const task = accepted(at(0));
    const decision = applyStatusQueryOutcome(
      task,
      {
        outcome: { kind: 'info_received', info: receipt(1) },
        received: [receipt(1)],
        initiatedBy: 'operator',
      },
      ctx(at(3)),
    );
    expect(decision.verdict).toBe('duplicate');
    expect(decision.patch).toEqual({});
  });

  it('новые сведения в ответе применяются по общим правилам', () => {
    const decision = applyStatusQueryOutcome(
      accepted(at(0)),
      {
        outcome: { kind: 'info_received', info: result(2) },
        received: [receipt(1)],
        initiatedBy: 'system',
      },
      ctx(at(10)),
    );
    expect(decision.verdict).toBe('applied');
    expect(decision.recordedOutcome).toBe('info_received');
    expect(statusOf(decision.task)).toBe('done');
    expect(decision.task.infoSource).toBe('status_query');
    expect(dueAction(decision.task)).toBeNull();
  });
});

describe('окончательный ответ «такой операции нет» (ADR-0018)', () => {
  const notFound = (task: TaskRules, now: Date) =>
    applyStatusQueryOutcome(
      task,
      { outcome: { kind: 'not_found' }, received: [], initiatedBy: 'system' },
      ctx(now),
    );

  it('закрытое задание без попыток — окончательный сразу, запросы прекращаются', () => {
    const decision = notFound(closed(createTask(at(0)), at(0)), at(10));
    expect(decision.recordedOutcome).toBe('not_found_final');
    expect(decision.task.notFoundFinalAt).toEqual(at(10));
    expect(decision.task.nextActionAt).toBeNull();
    expect(dueAction(decision.task)).toBeNull();
    expect(statusOf(decision.task)).toBe('closed');
  });

  it('закрытое задание без квитанции — окончательный только позже срока последней попытки плюс запас', () => {
    // Попытка в 12:00 действует до 12:03, запас 1 мин: граница — 12:04.
    const afterAttempt = attempt(createTask(at(0)), at(0), { kind: 'temporary_failure' }).decision
      .task;
    const task = closed(afterAttempt, at(1));

    const early = notFound(task, at(4));
    expect(early.recordedOutcome).toBe('not_found');
    expect(early.task.notFoundFinalAt).toBeNull();
    expect(early.task.nextActionAt).toEqual(at(4 + 20));

    const late = notFound(task, new Date(at(4).getTime() + 1000));
    expect(late.recordedOutcome).toBe('not_found_final');
    expect(dueAction(late.task)).toBeNull();
  });

  it('задание с квитанцией: ответ не окончательный, статус не меняется, запросы продолжаются', () => {
    const task = closed(accepted(at(0)), at(20));
    const decision = notFound(task, at(30));
    expect(decision.recordedOutcome).toBe('not_found');
    expect(techStateOf(decision.task)).toBe('closed_with_receipt');
    expect(dueAction(decision.task)).toBe('status_query');
  });

  it('незакрытое задание: ответ только записывается, статус не меняется', () => {
    const decision = notFound(accepted(at(0)), at(10));
    expect(decision.recordedOutcome).toBe('not_found');
    expect(statusOf(decision.task)).toBe('accepted');
    expect(decision.versionChanged).toBe(false);
  });

  it('квитанция после окончательного ответа снова включает запросы', () => {
    const final = notFound(closed(createTask(at(0)), at(0)), at(10)).task;
    const decision = applyInfo(
      final,
      { info: receipt(1), source: 'message', received: [] },
      ctx(at(50)),
    );
    expect(techStateOf(decision.task)).toBe('closed_with_receipt');
    expect(dueAction(decision.task)).toBe('status_query');
    expect(decision.task.nextActionAt).toEqual(at(60));
  });
});
