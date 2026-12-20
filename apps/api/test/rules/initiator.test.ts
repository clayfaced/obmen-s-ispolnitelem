import { describe, expect, it } from 'vitest';
import {
  applyAttemptOutcome,
  applyInfo,
  applyOperatorAction,
  createTask,
  initiatorView,
  renderText,
  startAttempt,
  stateReasons,
  type AttemptOutcome,
  type ExecutorInfo,
  type OperatorAction,
  type TaskRules,
  type TextMoment,
} from '../../src/rules/index.js';
import { at, hhmm, moment, rejection, receipt, result, THRESHOLDS } from './fixtures.js';

const ctx = (now: Date) => ({ now, thresholds: THRESHOLDS, hasOpenQueueRecords: false });

function attempt(task: TaskRules, now: Date, outcome: AttemptOutcome): TaskRules {
  const start = startAttempt(task, ctx(now));
  return applyAttemptOutcome(start.task, { outcome, received: [] }, ctx(now)).task;
}
function info(task: TaskRules, value: ExecutorInfo, now: Date): TaskRules {
  return applyInfo(task, { info: value, source: 'message', received: [] }, ctx(now)).task;
}
function act(task: TaskRules, action: OperatorAction, now: Date): TaskRules {
  const outcome = applyOperatorAction(task, action, ctx(now));
  if (!outcome.ok) throw new Error(outcome.reason);
  return outcome.decision.task;
}

/** Задание, у которого попытки падают с 12:00 до момента `minutes`. */
function failingUntil(minutes: number): TaskRules {
  let task = createTask(at(0));
  while (task.nextActionAt!.getTime() <= at(minutes).getTime()) {
    task = attempt(task, task.nextActionAt!, { kind: 'temporary_failure' });
  }
  return task;
}

/** Кто закрыл задание и чем его заменили — то, что знает модуль, а не ядро. */
interface Known {
  replacedByNumber?: number | null;
  closedByName?: string | null;
}

const view = (task: TaskRules, now: Date, known: Known = {}) =>
  initiatorView(task, {
    now,
    thresholds: THRESHOLDS,
    replacedByNumber: known.replacedByNumber ?? null,
    closedByName: known.closedByName ?? null,
  });
const text = (task: TaskRules, now: Date, known: Known = {}) =>
  renderText(view(task, now, known).text, moment);

const CLOSED_WARNING =
  'Не создавайте такое же задание повторно, не уточнив у оператора: исходное могло быть исполнено.';

describe('причины очереди, зависящие от времени (ADR-0016)', () => {
  it('«Долго не доставляется»: ждёт попытки дольше порога с создания, автоповторы не сбрасывают отсчёт', () => {
    expect(stateReasons(failingUntil(14), { now: at(14.9), thresholds: THRESHOLDS })).toEqual([]);
    expect(stateReasons(failingUntil(15), { now: at(15), thresholds: THRESHOLDS })).toEqual([
      { reason: 'slow_delivery', since: at(15) },
    ]);
  });

  it('«Повторить сейчас» после ошибки формата не сбрасывает отсчёт «Долго не доставляется»: он идёт с создания или возобновления', () => {
    const stopped = attempt(createTask(at(0)), at(10), { kind: 'format_error' });
    const retried = act(stopped, { kind: 'retry_now' }, at(12));
    expect(stateReasons(retried, { now: at(14.9), thresholds: THRESHOLDS })).toEqual([]);
    expect(stateReasons(retried, { now: at(15), thresholds: THRESHOLDS })).toEqual([
      { reason: 'slow_delivery', since: at(15) },
    ]);

    const closed = act(createTask(at(0)), { kind: 'consider_done', reason: 'Причина' }, at(5));
    const resumed = act(closed, { kind: 'resume' }, at(20));
    const stoppedAgain = attempt(resumed, at(21), { kind: 'format_error' });
    const retriedAgain = act(stoppedAgain, { kind: 'retry_now' }, at(22));
    expect(stateReasons(retriedAgain, { now: at(34.9), thresholds: THRESHOLDS })).toEqual([]);
    expect(stateReasons(retriedAgain, { now: at(35), thresholds: THRESHOLDS })).toEqual([
      { reason: 'slow_delivery', since: at(35) },
    ]);
  });

  it('уходит сама, когда пришла квитанция; «Нет результата» — через порог после квитанции', () => {
    const accepted = info(failingUntil(20), receipt(1), at(20));
    expect(stateReasons(accepted, { now: at(20), thresholds: THRESHOLDS })).toEqual([]);
    expect(stateReasons(accepted, { now: at(49.9), thresholds: THRESHOLDS })).toEqual([]);
    expect(stateReasons(accepted, { now: at(50), thresholds: THRESHOLDS })).toEqual([
      { reason: 'no_result', since: at(50) },
    ]);
    const done = info(accepted, result(2), at(55));
    expect(stateReasons(done, { now: at(60), thresholds: THRESHOLDS })).toEqual([]);
  });

  it('«Ошибка формата» — сразу, с момента остановки; уходит после ручного повтора', () => {
    const stopped = attempt(createTask(at(0)), at(3), { kind: 'format_error' });
    expect(stateReasons(stopped, { now: at(40), thresholds: THRESHOLDS })).toEqual([
      { reason: 'format_error', since: at(3) },
    ]);
    const retried = act(stopped, { kind: 'retry_now' }, at(4));
    expect(stateReasons(retried, { now: at(4), thresholds: THRESHOLDS })).toEqual([]);
  });

  it('закрытое задание из очереди уходит; после возобновления отсчёт идёт заново', () => {
    const closed = act(failingUntil(20), { kind: 'consider_done', reason: 'Причина' }, at(20));
    expect(stateReasons(closed, { now: at(60), thresholds: THRESHOLDS })).toEqual([]);
    const resumed = act(closed, { kind: 'resume' }, at(60));
    expect(stateReasons(resumed, { now: at(74), thresholds: THRESHOLDS })).toEqual([]);
    expect(stateReasons(resumed, { now: at(75), thresholds: THRESHOLDS })).toEqual([
      { reason: 'slow_delivery', since: at(75) },
    ]);
  });
});

describe('текст для инициатора', () => {
  it('«Передаётся»: передаём, действие не требуется', () => {
    const v = view(createTask(at(0)), at(0));
    expect(v).toMatchObject({
      status: 'sending',
      statusLabel: 'Передаётся',
      actionRequired: false,
      actionLine: 'Ваше действие: не требуется',
      statusHint: null,
      facts: [],
      warning: null,
    });
    expect(renderText(v.text, moment)).toBe('Передаём задание исполнителю.');
  });

  it('исполнитель недоступен: время начала серии сбоев отдаётся моментом, а не строкой', () => {
    const task = failingUntil(5);
    expect(view(task, at(5)).text).toEqual([
      'Исполнитель недоступен ',
      { since: at(0) },
      ', повторяем автоматически.',
    ]);
    expect(text(task, at(5))).toBe('Исполнитель недоступен с 12:00, повторяем автоматически.');
  });

  it('после порога «Долго не доставляется» — «Оператор в курсе»', () => {
    expect(text(failingUntil(20), at(20))).toBe(
      'Исполнитель недоступен с 12:00, повторяем автоматически. Оператор в курсе.',
    );
  });

  it('ошибка формата: «Задержка, оператор разбирается»', () => {
    const stopped = attempt(createTask(at(0)), at(0), { kind: 'format_error' });
    expect(text(stopped, at(1))).toBe('Задержка, оператор разбирается.');
  });

  it('«Принято исполнителем» — нейтральное «Ждём результат», после порога — задержка', () => {
    const accepted = info(createTask(at(0)), receipt(1), at(0));
    expect(view(accepted, at(1)).statusLabel).toBe('Принято исполнителем');
    expect(text(accepted, at(1))).toBe('Исполнитель принял задание. Ждём результат.');
    expect(text(accepted, at(30))).toBe(
      'Исполнитель принял задание, но результата долго нет. Задержка, оператор разбирается.',
    );
  });

  it('«Выполнено» — с платёжным документом и временем исполнения', () => {
    const done = info(
      info(createTask(at(0)), receipt(1), at(0)),
      result(2, 'ПП-0001', at(4)),
      at(5),
    );
    expect(text(done, at(5))).toBe(
      'Выплата произведена: платёжный документ ПП-0001, исполнено в 12:04.',
    );
  });

  it('«Отклонено» без замены — единственный случай «Ваше действие: требуется»', () => {
    const rejected = info(createTask(at(0)), rejection(1, 'Получатель заблокирован'), at(0));
    const v = view(rejected, at(1));
    expect(v.actionRequired).toBe(true);
    expect(v.actionLine).toBe('Ваше действие: требуется');
    expect(text(rejected, at(1))).toBe(
      'Исполнитель отказал: «Получатель заблокирован». Создайте исправленное задание.',
    );
  });

  it('причина отказа — цитата исполнителя: в кавычках и как пришла; без причины — без двоеточия', () => {
    const text1 = (reason: string) =>
      text(info(createTask(at(0)), rejection(1, reason), at(0)), at(1));
    expect(text1('Сбербанк вернул выплату')).toBe(
      'Исполнитель отказал: «Сбербанк вернул выплату». Создайте исправленное задание.',
    );
    expect(text1('ИНН получателя неверен')).toBe(
      'Исполнитель отказал: «ИНН получателя неверен». Создайте исправленное задание.',
    );
    expect(text1(' ')).toBe('Исполнитель отказал. Создайте исправленное задание.');
  });

  it('«Отклонено» с заменой — действие не требуется, ссылка на исправленное', () => {
    const rejected = info(createTask(at(0)), rejection(1, 'Получатель заблокирован'), at(0));
    expect(view(rejected, at(1), { replacedByNumber: 1025 }).actionRequired).toBe(false);
    expect(text(rejected, at(1), { replacedByNumber: 1025 })).toBe(
      'Исполнитель отказал: «Получатель заблокирован». Заменено исправленным заданием № 1025.',
    );
  });

  it('«Закрыто без подтверждения»: под статусом — предупреждение и имя закрывшего оператора, ниже — факты закрытия, пояснение — в подсказке у статуса (ADR-0008)', () => {
    const closed = act(
      failingUntil(20),
      { kind: 'consider_done', reason: 'Исполнитель лежит' },
      at(20),
    );
    const v = view(closed, at(21), { closedByName: 'Татьяна Белова' });
    expect(v).toEqual({
      status: 'closed',
      statusLabel: 'Закрыто без подтверждения',
      actionRequired: false,
      actionLine: 'Ваше действие: не требуется',
      text: [],
      statusHint:
        'Исполнитель не подтвердил исполнение. Если результат придёт позже, статус сменится на «Выполнено».',
      warning: {
        text: CLOSED_WARNING,
        facts: [{ term: 'Кто закрыл', text: 'Татьяна Белова' }],
      },
      facts: [
        { term: 'Время закрытия', dateTime: at(20) },
        { term: 'Причина закрытия', text: 'Исполнитель лежит' },
      ],
    });
  });

  it('«Закрыто без подтверждения» после квитанции — фактом «Исполнитель: принял задание, результата нет»', () => {
    const closed = act(failingUntil(20), { kind: 'consider_done', reason: 'Причина' }, at(20));
    const withReceipt = info(closed, receipt(1), at(25));
    expect(view(withReceipt, at(25), { closedByName: 'Олег Миронов' }).facts).toEqual([
      { term: 'Время закрытия', dateTime: at(20) },
      { term: 'Причина закрытия', text: 'Причина' },
      { term: 'Исполнитель', text: 'принял задание, результата нет' },
    ]);
  });

  it('имя закрывшего неизвестно — предупреждение без него', () => {
    const closed = act(failingUntil(20), { kind: 'consider_done', reason: 'Причина' }, at(20));
    expect(view(closed, at(21)).warning).toEqual({ text: CLOSED_WARNING, facts: [] });
  });

  it('момент другого дня встаёт во фразу без лишнего предлога: интерфейс пишет «18 декабря в 12:04», «с 18 декабря, 12:00»', () => {
    const otherDay = (part: TextMoment) =>
      'at' in part ? `18 декабря в ${hhmm(part.at)}` : `с 18 декабря, ${hhmm(part.since)}`;
    const done = info(
      info(createTask(at(0)), receipt(1), at(0)),
      result(2, 'ПП-0001', at(4)),
      at(5),
    );
    expect(renderText(view(done, at(5)).text, otherDay)).toBe(
      'Выплата произведена: платёжный документ ПП-0001, исполнено 18 декабря в 12:04.',
    );
    expect(renderText(view(failingUntil(5), at(5)).text, otherDay)).toBe(
      'Исполнитель недоступен с 18 декабря, 12:00, повторяем автоматически.',
    );
  });

  it('«Выполнено» после закрытия — с пометкой о закрытии', () => {
    const closed = act(failingUntil(20), { kind: 'consider_done', reason: 'Причина' }, at(20));
    const done = info(closed, result(2, 'ПП-0002', at(28)), at(30));
    expect(view(done, at(30))).toMatchObject({ warning: null, statusHint: null, facts: [] });
    expect(text(done, at(30))).toBe(
      'Выплата произведена: платёжный документ ПП-0002, исполнено в 12:28. Раньше оператор закрывал задание без подтверждения, результат пришёл позже.',
    );
  });
});
