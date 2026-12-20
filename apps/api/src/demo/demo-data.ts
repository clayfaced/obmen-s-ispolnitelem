import { unparsedMessageSummary, unparsedResolvedSummary } from '../audit/exchange-texts.js';
import type { ExecutorInfo, RuleThresholds } from '../rules/index.js';
import { DemoRows, type EmulatorOperation, type FirstIds } from './demo-rows.js';
import { type DemoRun, foundAt, ReconciliationHistory } from './reconciliation-history.js';
import { SeededRandom } from './random.js';
import {
  type Checkpoint,
  type ExecutorBehavior,
  type ExecutorState,
  type OperatorAction,
  type OperatorStep,
  type Rejection,
  simulateTask,
} from './task-simulation.js';
import { type TaskIdentity, TaskStory } from './task-story.js';

/** Зерно генератора: те же входные данные дают те же демо-данные. */
export const DEMO_SEED = 20_261_219;

/** Сколько заданий создают демо-данные. */
export const DEMO_TASK_COUNT = 5000;

/** Правила исполнителя, которые действуют на эмуляторе: с ними согласованы отказы. */
export interface ExecutorRules {
  executionDelaySeconds: number;
  amountLimitKopecks: number;
  blockedRecipientCodes: string[];
}

export interface DemoInput {
  /** Момент заполнения: все даты отсчитываются назад от него, за 30 дней. */
  now: Date;
  seed?: number;
  thresholds: RuleThresholds;
  /** Таймаут запроса к исполнителю: столько длится попытка без ответа. */
  executorTimeoutMs: number;
  /** Три инициатора: первый создаёт больше всех заданий. */
  initiators: ReadonlyArray<{ id: number }>;
  operators: ReadonlyArray<{ id: number }>;
  recipients: ReadonlyArray<{ id: number; code: string; name: string }>;
  executor: ExecutorRules;
  firstIds: FirstIds;
}

/**
 * Истории заданий, кроме обычной «Выполнено». Числа — сколько заданий с такой историей.
 * Отклонённые делятся между заблокированными получателями и суммой выше лимита.
 */
export const DEMO_SCENARIOS = {
  /** Исполнитель недоступен от 20 с до 6 мин, затем «Выполнено». */
  outage: 60,
  /** Ответ на первую попытку потерян, итог пришёл сообщениями. */
  lostResponse: 25,
  /** Ответ на первую попытку не разобран (неразобранное сообщение), итог — сообщениями. */
  unparsedResponse: 3,
  /** Сообщение с результатом не разобрано, результат получен запросом состояния. */
  garbledResult: 3,
  rejectedBlocked: 90,
  rejectedOverLimit: 60,
  /** «Закрыто без подтверждения»: исполнитель был недоступен, затем окончательное «такой операции нет». */
  closedWithoutReceipt: 12,
  /** «Закрыто без подтверждения» с квитанцией: результата нет, запросы состояния продолжаются. */
  closedWithReceipt: 4,
  /** Закрыто без квитанции, затем квитанция: «Сведения после закрытия». */
  closedLateReceipt: 2,
  /** Закрыто с квитанцией, затем результат: «Выполнено» и «Сведения после закрытия». */
  closedLateResult: 4,
  /** «Выполнено», затем сообщение с отказом: «Противоречивые сведения». */
  contradiction: 3,
  formatError: 3,
  /** «Принято исполнителем» дольше порога: у операции эмулятора нет срока исполнения. */
  noResult: 12,
  /** «Принято исполнителем» в пределах порога: эмулятор исполнит через 10–30 с после заполнения. */
  acceptedRecent: 6,
  /** «Передаётся»: созданы перед заполнением, попытку сделает фоновый процесс. */
  sending: 8,
  /**
   * «Передаётся» дольше порога «Долго не доставляется»: исполнитель недоступен, и на пульте
   * эмулятора для ключа включён сбой недоступности до выключения — задание остаётся в очереди.
   */
  slowDelivery: 1,
  /** Ошибка формата, оператор нажал «Повторить сейчас», затем «Выполнено». */
  formatErrorRetried: 2,
  /** Оператор закрыл задание, пока исполнитель был недоступен, затем возобновил доставку. */
  closedAndResumed: 2,
  /** «Противоречивые сведения», разобранные оператором с комментарием. */
  contradictionResolved: 1,
  /** «Сведения после закрытия», разобранные оператором с комментарием. */
  closedLateResultResolved: 1,
  /** Как `garbledResult`, сообщение разобрано оператором с комментарием. */
  garbledResultResolved: 2,
  /** Как `unparsedResponse`, ответ разобран оператором с комментарием. */
  unparsedResponseResolved: 1,
  /** Сообщения с незнакомым ключом операции. Это не задания. */
  unknownKeyMessages: 2,
  /** Сообщение с незнакомым ключом, разобранное оператором. */
  unknownKeyMessagesResolved: 1,
} as const;

/** Как расхождение сверки получилось у исполнителя (спецификация, «Сверка»). */
export type DiscrepancyStory =
  /** У нас «Выполнено», а исполнитель потерял исполнение у себя: операция снова принята. */
  | 'doneNotExecuted'
  /** У нас «Отклонено», а исполнитель позже исполнил операцию, не сообщив. Критическое. */
  | 'rejectedExecuted'
  /**
   * У нас «Отклонено», а исполнитель позже вернул операцию в работу, не сообщив: она принята и
   * не исполнена. Не критическое, с предупреждением о двойной выплате.
   */
  | 'rejectedAccepted'
  /** Ответ на попытку потерян, исполнитель без защиты от повторов исполнил повтор. Критическое. */
  | 'executedTwice'
  /** Квитанция пришла, затем исполнитель потерял операцию; оператор закрыл задание. */
  | 'receiptLost'
  /** Исполненная операция, которой нет у нас. */
  | 'foreignExecuted'
  /** Принятая операция, которой нет у нас. */
  | 'foreignAccepted';

export interface DemoDiscrepancy {
  story: DiscrepancyStory;
  /** Какой запуск нашёл расхождение: первый (5–7 дней назад) или второй (в последние 1,5 ч). */
  foundBy: 1 | 2;
  /** Комментарий оператора, если расхождение разобрано до второго запуска. */
  resolution?: string;
}

/**
 * Расхождения двух запусков сверки в прошлом. Второй запуск застаёт разобранные как «уже
 * разобрано», неразобранное первого — в очереди, и находит свои. Новая сверка на этих данных
 * находит ровно неразобранные.
 */
export const DEMO_DISCREPANCIES: readonly DemoDiscrepancy[] = [
  {
    story: 'doneNotExecuted',
    foundBy: 1,
    resolution:
      'Выплату подтвердили выпиской банка: исполнитель не отразил исполнение у себя, обращение к нему направлено',
  },
  { story: 'rejectedExecuted', foundBy: 1 },
  {
    story: 'executedTwice',
    foundBy: 1,
    resolution: 'Получатель вернул вторую выплату, возврат подтверждён выпиской банка',
  },
  {
    story: 'foreignExecuted',
    foundBy: 1,
    resolution:
      'Выплату провела бухгалтерия напрямую у исполнителя по служебной записке, задание не создавали',
  },
  { story: 'doneNotExecuted', foundBy: 2 },
  { story: 'receiptLost', foundBy: 2 },
  { story: 'foreignAccepted', foundBy: 2 },
  { story: 'rejectedAccepted', foundBy: 2 },
];

type Scenario =
  | 'done'
  | 'corrected'
  | Exclude<
      keyof typeof DEMO_SCENARIOS,
      'rejectedBlocked' | 'rejectedOverLimit' | 'unknownKeyMessages' | 'unknownKeyMessagesResolved'
    >
  | 'rejected'
  | Exclude<DiscrepancyStory, 'foreignExecuted' | 'foreignAccepted'>;

interface PlannedTask {
  scenario: Scenario;
  createdAt: Date;
  initiatorId: number;
  recipient: { id: number; code: string; name: string };
  amountKopecks: number;
  purpose: string;
  rejection?: Rejection;
  replaces?: PlannedTask;
  /** Исправленное задание, которое заменило это отклонённое. */
  replacedBy?: PlannedTask;
  discrepancy?: DemoDiscrepancy;
  number?: number;
}

/** Операция исполнителя, которой нет у нас: её находит сверка. */
interface PlannedForeign {
  registeredAt: Date;
  recipient: { code: string; name: string };
  amountKopecks: number;
  purpose: string;
  discrepancy: DemoDiscrepancy;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Доли заданий трёх инициаторов. */
const INITIATOR_SHARES = [0.45, 0.35, 0.2];

const OUTAGE_FAILURES = ['refused', 'unavailable', 'timeout'] as const;

const CONTRADICTION: Rejection = {
  code: 'payment_returned',
  message: 'Выплата возвращена банком получателя: счёт закрыт',
};

const CLOSE_WITHOUT_RECEIPT = [
  'Исполнитель недоступен; выплату провели вручную через банк-клиент',
  'Срочная выплата: провели платёжным поручением, не дожидаясь исполнителя',
  'Исполнитель не отвечает; получатель подтвердил оплату другим путём',
];

const CLOSE_WITH_RECEIPT = [
  'Исполнитель подтвердил по телефону, что выплата проведена',
  'Получатель подтвердил поступление средств',
  'Поступление подтверждено выпиской банка',
];

/** Комментарии операторов к разбору записей очереди и неразобранных сообщений. */
const RESOLUTIONS = {
  contradiction:
    'Банк вернул выплату: счёт получателя закрыт. Инициатор уведомлён, создаст задание с новыми реквизитами',
  afterClose: 'Сверили с банк-клиентом: вручную выплату не проводили, прошла одна выплата',
  garbledResult: 'Результат получен запросом состояния, задание выполнено',
  unparsedResponse: 'Ответ обрезан при передаче; итог пришёл сообщениями исполнителя',
  unknownKey:
    'Исполнитель подтвердил: сообщение о его тестовой операции, к нашим заданиям не относится',
};

const MONTHS = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
];

const RUBLES = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });

/**
 * Демо-данные (ADR-0019): 5000 заданий трёх инициаторов за 30 дней и согласованное с ними
 * состояние эмулятора. Каждое задание проходит свою историю через ядро правил, поэтому поля,
 * версии, сведения, журнал обмена и хронология такие же, как после настоящего обмена.
 * Функция чистая: те же входные данные и зерно дают те же строки.
 */
export function generateDemoData(input: DemoInput): DemoRows {
  const random = new SeededRandom(input.seed ?? DEMO_SEED);
  const rows = new DemoRows(input.firstIds);
  const runs = planRuns(input, rows, random);
  const { tasks: plan, foreign } = planTasks(input, random, runs);
  const history = new ReconciliationHistory(rows, input.thresholds, runs);
  const now = input.now.getTime();
  let paymentDocument = 100_000;
  const nextPaymentDocument = () => String(++paymentDocument);
  const operator = () => random.pick(input.operators).id;
  /** Разбор найденного запуском: после него и до следующего запуска. */
  const resolutionAfter = (run: DemoRun) => {
    const next = runs[runs.indexOf(run) + 1]?.startedAt.getTime() ?? now;
    const at = foundAt(run).getTime() + random.between(1 * HOUR, 2 * DAY);
    return new Date(Math.round(Math.min(at, next - 10 * MINUTE)));
  };

  // Номера — по времени создания, заранее: отклонённое знает номер своей замены.
  for (const planned of plan) planned.number = rows.taskNumber();

  for (const planned of plan) {
    const number = planned.number ?? rows.taskNumber();
    const identity: TaskIdentity = {
      number,
      operationKey: random.uuidV7(planned.createdAt),
      submissionKey: random.uuidV4(),
      initiatorId: planned.initiatorId,
      recipientId: planned.recipient.id,
      recipient: { code: planned.recipient.code, name: planned.recipient.name },
      amountKopecks: planned.amountKopecks,
      purpose: planned.purpose,
      createdAt: planned.createdAt,
      replacesNumber: planned.replaces?.number ?? null,
    };
    const story = new TaskStory(rows, input.thresholds, identity, (at) => random.uuidV7(at));

    const { behavior, steps, until } = storyPlan(planned, input, random, operator);
    if (planned.scenario === 'slowDelivery') rows.unavailableKeys.push(identity.operationKey);

    // Расхождение видят запуск, который его нашёл, и следующие; разбор — между ними.
    const checkpoints: Checkpoint[] = [];
    if (planned.discrepancy !== undefined) {
      const { foundBy, resolution } = planned.discrepancy;
      const seenBy = runs.slice(foundBy - 1);
      for (const run of seenBy) {
        checkpoints.push({ at: foundAt(run), run: (state) => history.seeTask(run, story, state) });
      }
      const found = seenBy[0];
      if (resolution !== undefined && found !== undefined) {
        steps.push({
          at: resolutionAfter(found),
          operatorId: operator(),
          step: { kind: 'resolve_record', record: 'discrepancy', comment: resolution },
        });
      }
    }
    // Замена исправленным — событие истории отклонённого: версия карточки — на тот момент.
    const replacement = planned.replacedBy;
    if (replacement?.number !== undefined) {
      const { createdAt, number: correctedNumber } = replacement;
      checkpoints.push({ at: createdAt, run: () => story.replacedBy(createdAt, correctedNumber) });
    }

    const operation = simulateTask(story, behavior, {
      until,
      operator: steps,
      checkpoints,
      timeoutMs: input.executorTimeoutMs,
      random,
      nextPaymentDocument,
    });
    rows.tasks.push(story.taskRow());
    if (operation !== null) rows.operations.push(operation);
  }

  for (const planned of foreign) {
    const { operation, state } = foreignOperation(planned, input, random, nextPaymentDocument);
    rows.operations.push(operation);
    const { foundBy, resolution } = planned.discrepancy;
    const [found, ...later] = runs.slice(foundBy - 1);
    if (found === undefined) continue;
    history.seeForeign(found, state);
    if (resolution !== undefined) {
      history.resolveForeign(
        resolutionAfter(found),
        operator(),
        state.raw.operationKey,
        resolution,
      );
    }
    for (const run of later) history.seeForeign(run, state);
  }
  history.finish((run) => runScope(run, plan, rows.operations, input.thresholds));
  addUnknownKeyMessages(rows, input, random);
  return rows;
}

/** История одного задания: поведение исполнителя, действия операторов и до какого момента она идёт. */
interface StoryPlan {
  behavior: ExecutorBehavior;
  steps: OperatorAction[];
  until: Date;
}

/** Что происходит с заданием по его сценарию (`DEMO_SCENARIOS`, `DEMO_DISCREPANCIES`). */
function storyPlan(
  planned: PlannedTask,
  input: DemoInput,
  random: SeededRandom,
  operator: () => number,
): StoryPlan {
  const now = input.now.getTime();
  const created = planned.createdAt.getTime();
  const usual = () =>
    input.executor.executionDelaySeconds * SECOND + Math.round(random.between(0, 900));
  const at = (ms: number) => new Date(Math.round(ms));
  const steps: OperatorAction[] = [];
  const act = (ms: number, step: OperatorStep) =>
    steps.push({ at: at(ms), operatorId: operator(), step });
  let behavior: ExecutorBehavior = { executeAfterMs: usual() };
  let until = input.now;

  switch (planned.scenario) {
    case 'done':
    case 'corrected':
      break;
    case 'outage':
      behavior.outage = {
        from: at(created - random.between(0, 5 * MINUTE)),
        until: at(created + random.between(20 * SECOND, 6 * MINUTE)),
        failure: random.pick(OUTAGE_FAILURES),
      };
      break;
    case 'slowDelivery':
      // Сбой на пульте действует до выключения: задание так и остаётся «Передаётся».
      behavior.outage = {
        from: at(created - random.between(0, MINUTE)),
        until: at(now + 365 * DAY),
        failure: 'unavailable',
      };
      break;
    case 'lostResponse':
      behavior.lostResponseOn = 1;
      break;
    case 'unparsedResponse':
    case 'unparsedResponseResolved':
      behavior.unparsedResponseOn = 1;
      if (planned.scenario === 'unparsedResponseResolved') {
        act(created + random.between(30 * MINUTE, 4 * HOUR), {
          kind: 'resolve_message',
          comment: RESOLUTIONS.unparsedResponse,
        });
      }
      break;
    case 'garbledResult':
    case 'garbledResultResolved':
      behavior.garbledResult = true;
      if (planned.scenario === 'garbledResultResolved') {
        act(created + random.between(1 * HOUR, 6 * HOUR), {
          kind: 'resolve_message',
          comment: RESOLUTIONS.garbledResult,
        });
      }
      break;
    case 'rejected':
      behavior = { executeAfterMs: null, rejection: planned.rejection };
      break;
    case 'closedWithoutReceipt': {
      const closeAt = created + random.between(4 * MINUTE, 15 * MINUTE);
      act(closeAt, { kind: 'close', reason: random.pick(CLOSE_WITHOUT_RECEIPT) });
      behavior.outage = {
        from: at(created - random.between(0, 2 * MINUTE)),
        until: at(closeAt + random.between(5 * MINUTE, 40 * MINUTE)),
        failure: random.pick(OUTAGE_FAILURES),
      };
      break;
    }
    case 'closedAndResumed': {
      // Закрыли, пока исполнитель был недоступен, и поторопились: выплату другим путём
      // не провели. Возобновление отправляет попытку сразу.
      const closeAt = created + random.between(4 * MINUTE, 10 * MINUTE);
      act(closeAt, { kind: 'close', reason: random.pick(CLOSE_WITHOUT_RECEIPT) });
      act(closeAt + random.between(20 * MINUTE, 2 * HOUR), { kind: 'resume' });
      behavior.outage = {
        from: at(created - random.between(0, 2 * MINUTE)),
        until: at(closeAt + random.between(5 * MINUTE, 15 * MINUTE)),
        failure: random.pick(OUTAGE_FAILURES),
      };
      break;
    }
    case 'closedWithReceipt':
      behavior = { executeAfterMs: null };
      act(created + random.between(10 * MINUTE, 40 * MINUTE), {
        kind: 'close',
        reason: random.pick(CLOSE_WITH_RECEIPT),
      });
      break;
    case 'closedLateReceipt': {
      // Первая попытка дошла, но ответ потерян, и исполнитель пропал вместе с сообщениями.
      const closeAt = created + random.between(5 * MINUTE, 12 * MINUTE);
      const back = at(closeAt + random.between(15 * MINUTE, 40 * MINUTE));
      act(closeAt, { kind: 'close', reason: random.pick(CLOSE_WITHOUT_RECEIPT) });
      behavior = {
        executeAfterMs: null,
        lostResponseOn: 1,
        outage: { from: at(created + 2 * SECOND), until: back, failure: 'refused' },
        holdMessagesUntil: back,
      };
      break;
    }
    case 'closedLateResult':
    case 'closedLateResultResolved':
      behavior = { executeAfterMs: Math.round(random.between(40 * MINUTE, 90 * MINUTE)) };
      act(created + random.between(20 * MINUTE, 35 * MINUTE), {
        kind: 'close',
        reason: random.pick(CLOSE_WITH_RECEIPT),
      });
      if (planned.scenario === 'closedLateResultResolved') {
        act(created + random.between(3 * HOUR, 8 * HOUR), {
          kind: 'resolve_record',
          record: 'after_close',
          comment: RESOLUTIONS.afterClose,
        });
      }
      break;
    case 'contradiction':
    case 'contradictionResolved': {
      const contradictionAt = created + random.between(5 * MINUTE, 60 * MINUTE);
      behavior.contradiction = { at: at(contradictionAt), rejection: CONTRADICTION };
      if (planned.scenario === 'contradictionResolved') {
        act(contradictionAt + random.between(30 * MINUTE, 4 * HOUR), {
          kind: 'resolve_record',
          record: 'contradiction',
          comment: RESOLUTIONS.contradiction,
        });
      }
      break;
    }
    case 'formatError':
      behavior.formatErrorOn = 1;
      break;
    case 'formatErrorRetried':
      behavior.formatErrorOn = 1;
      act(created + random.between(3 * MINUTE, 40 * MINUTE), { kind: 'retry_now' });
      break;
    case 'noResult':
      behavior = { executeAfterMs: null };
      break;
    case 'acceptedRecent':
      behavior = {
        executeAfterMs: 0,
        executeAt: at(now + random.between(10 * SECOND, 30 * SECOND)),
      };
      break;
    case 'sending':
      until = planned.createdAt;
      break;
    case 'doneNotExecuted':
      behavior.revertExecutionAfterMs = Math.round(random.between(5 * MINUTE, 30 * MINUTE));
      break;
    case 'rejectedExecuted':
      behavior = {
        executeAfterMs: null,
        rejection: planned.rejection,
        executeAfterRejectionMs: Math.round(random.between(20 * MINUTE, 3 * HOUR)),
      };
      break;
    case 'rejectedAccepted':
      behavior = {
        executeAfterMs: null,
        rejection: planned.rejection,
        acceptAfterRejectionMs: Math.round(random.between(20 * MINUTE, 3 * HOUR)),
      };
      break;
    case 'executedTwice':
      // Ответ на первую попытку потерян, сообщения задержаны: уходит вторая попытка,
      // и исполнитель без защиты от повторов исполняет операцию ещё раз.
      behavior = {
        ...behavior,
        lostResponseOn: 1,
        holdMessagesUntil: at(created + 90 * SECOND),
        noIdempotency: true,
      };
      break;
    case 'receiptLost':
      behavior = {
        executeAfterMs: null,
        loseOperationAfterMs: Math.round(random.between(1 * MINUTE, 3 * MINUTE)),
      };
      act(created + random.between(20 * MINUTE, 40 * MINUTE), {
        kind: 'close',
        reason: random.pick(CLOSE_WITH_RECEIPT),
      });
      break;
  }

  return { behavior, steps, until };
}

/**
 * Задания с историями, содержанием и временем создания, по возрастанию времени создания, и
 * операции исполнителя, которых нет у нас.
 */
function planTasks(
  input: DemoInput,
  random: SeededRandom,
  runs: readonly DemoRun[],
): { tasks: PlannedTask[]; foreign: PlannedForeign[] } {
  const now = input.now.getTime();
  const limit = input.executor.amountLimitKopecks;
  const blocked = new Set(input.executor.blockedRecipientCodes);
  const allowed = shuffled(
    input.recipients.filter((recipient) => !blocked.has(recipient.code)),
    random,
  );
  const blockedRecipients = input.recipients.filter((recipient) => blocked.has(recipient.code));
  const initiators = input.initiators.map((initiator, index) => ({
    id: initiator.id,
    share: INITIATOR_SHARES[index] ?? 0.1,
  }));

  // Несколько получателей встречаются заметно чаще остальных.
  const weightedRecipients = allowed.map((item, rank) => ({ item, weight: 1 / (rank + 1) ** 0.7 }));
  const recipient = () => random.weighted(weightedRecipients, (entry) => entry.weight).item;
  const initiator = () => random.weighted(initiators, (item) => item.share).id;
  const amount = () => Math.min(typicalAmount(random), Math.floor(limit * 0.9));
  const task = (
    scenario: Scenario,
    createdAt: Date,
    extra: Partial<PlannedTask> = {},
  ): PlannedTask => ({
    scenario,
    createdAt,
    initiatorId: initiator(),
    recipient: recipient(),
    amountKopecks: amount(),
    purpose: purposeFor(createdAt, random),
    ...extra,
  });
  const many = (count: number, make: () => PlannedTask) => Array.from({ length: count }, make);
  const businessAgo = (min: number, max: number) => businessMoment(random, now, min, max);
  const ago = (min: number, max: number) => new Date(Math.round(now - random.between(min, max)));
  // Отказы — по правилам исполнителя: заблокированный получатель или сумма выше лимита.
  const blockedRejection = (scenario: Scenario, createdAt: Date) =>
    task(scenario, createdAt, {
      recipient: random.pick(blockedRecipients),
      rejection: { code: 'recipient_blocked', message: 'Получатель заблокирован исполнителем' },
    });
  const overLimitRejection = (scenario: Scenario, createdAt: Date) =>
    task(scenario, createdAt, {
      amountKopecks: Math.round((limit * random.between(1.05, 2.8)) / 100_000) * 100_000,
      rejection: {
        code: 'amount_over_limit',
        message: `Сумма выше лимита исполнителя: ${RUBLES.format(limit / 100)}`,
      },
    });
  const S = DEMO_SCENARIOS;

  const special: PlannedTask[] = [
    ...many(S.outage, () => task('outage', businessAgo(30 * MINUTE, 30 * DAY))),
    ...many(S.lostResponse, () => task('lostResponse', businessAgo(30 * MINUTE, 30 * DAY))),
    ...many(S.unparsedResponse, () => task('unparsedResponse', businessAgo(2 * HOUR, 5 * DAY))),
    ...many(S.garbledResult, () => task('garbledResult', businessAgo(2 * HOUR, 5 * DAY))),
    ...many(S.closedWithoutReceipt, () =>
      task('closedWithoutReceipt', businessAgo(3 * HOUR, 30 * DAY)),
    ),
    ...many(S.closedWithReceipt, () => task('closedWithReceipt', ago(2 * HOUR, 6 * HOUR))),
    ...many(S.closedLateReceipt, () => task('closedLateReceipt', ago(2 * HOUR, 5 * HOUR))),
    ...many(S.closedLateResult, () => task('closedLateResult', businessAgo(6 * HOUR, 4 * DAY))),
    ...many(S.contradiction, () => task('contradiction', businessAgo(3 * HOUR, 5 * DAY))),
    ...many(S.formatError, () => task('formatError', ago(30 * MINUTE, 2 * DAY))),
    ...many(S.noResult, () => task('noResult', ago(10 * MINUTE, 4 * HOUR))),
    ...many(S.acceptedRecent, () => task('acceptedRecent', ago(6 * SECOND, 30 * SECOND))),
    ...many(S.sending, () => task('sending', ago(1 * SECOND, 15 * SECOND))),
    ...many(S.slowDelivery, () => task('slowDelivery', ago(3 * MINUTE, 10 * MINUTE))),
    ...many(S.formatErrorRetried, () => task('formatErrorRetried', businessAgo(1 * DAY, 20 * DAY))),
    ...many(S.closedAndResumed, () => task('closedAndResumed', businessAgo(1 * DAY, 20 * DAY))),
    ...many(S.contradictionResolved, () =>
      task('contradictionResolved', businessAgo(1 * DAY, 10 * DAY)),
    ),
    ...many(S.closedLateResultResolved, () =>
      task('closedLateResultResolved', businessAgo(1 * DAY, 10 * DAY)),
    ),
    ...many(S.garbledResultResolved, () =>
      task('garbledResultResolved', businessAgo(1 * DAY, 10 * DAY)),
    ),
    ...many(S.unparsedResponseResolved, () =>
      task('unparsedResponseResolved', businessAgo(1 * DAY, 10 * DAY)),
    ),
  ];

  const blockedCount = blockedRecipients.length > 0 ? S.rejectedBlocked : 0;
  const rejected: PlannedTask[] = [
    ...many(blockedCount, () => blockedRejection('rejected', businessAgo(30 * MINUTE, 30 * DAY))),
    ...many(S.rejectedBlocked + S.rejectedOverLimit - blockedCount, () =>
      overLimitRejection('rejected', businessAgo(30 * MINUTE, 30 * DAY)),
    ),
  ];

  // Расхождения: найденные первым запуском — до него, вторым — между запусками.
  const foreign: PlannedForeign[] = [];
  const [, secondRun] = runs;
  for (const discrepancy of DEMO_DISCREPANCIES) {
    const at =
      discrepancy.foundBy === 1 ? businessAgo(8 * DAY, 20 * DAY) : businessAgo(1 * DAY, 4 * DAY);
    switch (discrepancy.story) {
      case 'foreignExecuted':
      case 'foreignAccepted':
        foreign.push({
          registeredAt: at,
          recipient: recipient(),
          amountKopecks: amount(),
          purpose: purposeFor(at, random),
          discrepancy,
        });
        break;
      case 'rejectedExecuted':
      case 'rejectedAccepted': {
        const reject = blockedRecipients.length > 0 ? blockedRejection : overLimitRejection;
        rejected.push({ ...reject(discrepancy.story, at), discrepancy });
        break;
      }
      case 'receiptLost': {
        // Квитанция, потеря операции и закрытие — до второго запуска.
        const before = (secondRun?.startedAt.getTime() ?? now) - random.between(2 * HOUR, 4 * HOUR);
        special.push(task('receiptLost', new Date(Math.round(before)), { discrepancy }));
        break;
      }
      default:
        special.push(task(discrepancy.story, at, { discrepancy }));
    }
  }

  // Почти все отказы инициаторы уже заменили исправленными; свежие и редкие старые ждут их
  // действия. Отклонённое, которое исполнитель потом исполнил или оставил принятым, заменено:
  // так выплата прошла или может пройти дважды.
  const corrected: PlannedTask[] = [];
  for (const original of rejected) {
    const age = now - original.createdAt.getTime();
    const replaced =
      original.scenario === 'rejectedExecuted' ||
      original.scenario === 'rejectedAccepted' ||
      (age >= 6 * HOUR && random.chance(0.9));
    if (!replaced) continue;
    const createdAt = new Date(
      Math.round(
        Math.min(
          original.createdAt.getTime() + random.between(3 * MINUTE, 26 * HOUR),
          now - 20 * MINUTE,
        ),
      ),
    );
    const replacement: PlannedTask = {
      scenario: 'corrected',
      createdAt,
      initiatorId: original.initiatorId,
      recipient:
        original.rejection?.code === 'recipient_blocked' ? recipient() : original.recipient,
      amountKopecks:
        original.rejection?.code === 'amount_over_limit'
          ? Math.round((limit * random.between(0.3, 0.95)) / 10_000) * 10_000
          : original.amountKopecks,
      purpose: original.purpose,
      replaces: original,
    };
    original.replacedBy = replacement;
    corrected.push(replacement);
  }

  const doneCount = DEMO_TASK_COUNT - special.length - rejected.length - corrected.length;
  const done = many(doneCount, () => task('done', businessAgo(15 * MINUTE, 30 * DAY)));

  const tasks = [...special, ...rejected, ...corrected, ...done]
    .map((planned, order) => ({ planned, order }))
    .sort(
      (a, b) => a.planned.createdAt.getTime() - b.planned.createdAt.getTime() || a.order - b.order,
    )
    .map(({ planned }) => planned);
  return { tasks, foreign };
}

/**
 * Два запуска сверки: первый — 5–7 дней назад, второй — в последние полтора часа, каждый
 * своим оператором. Период — как его выбирают в интерфейсе: 30 календарных дней по Москве,
 * включая день запуска.
 */
function planRuns(input: DemoInput, rows: DemoRows, random: SeededRandom): DemoRun[] {
  const now = input.now.getTime();
  const starts = [
    businessMoment(random, now, 5 * DAY, 7 * DAY),
    new Date(Math.round(now - random.between(40 * MINUTE, 90 * MINUTE))),
  ];
  return starts.map((startedAt, index) => {
    const day = moscowMidnight(startedAt.getTime());
    const operator = input.operators[index % input.operators.length];
    if (operator === undefined) throw new Error('Демо-данные: нет операторов');
    return {
      id: rows.id('reconciliationRun'),
      operatorId: operator.id,
      startedAt,
      from: new Date(day - 29 * DAY),
      to: new Date(day + DAY),
    };
  });
}

/** Начало суток по Москве, в которые попал момент. */
function moscowMidnight(at: number): number {
  const moscow = at + 3 * HOUR;
  return moscow - (moscow % DAY) - 3 * HOUR;
}

/**
 * Сколько заданий и операций было у запуска: задания, созданные в периоде до запуска, и операции,
 * зарегистрированные в периоде, расширенном на срок попытки с запасом, — тоже до запуска.
 */
function runScope(
  run: DemoRun,
  plan: readonly PlannedTask[],
  operations: readonly EmulatorOperation[],
  thresholds: RuleThresholds,
) {
  const from = run.from.getTime();
  const started = run.startedAt.getTime();
  const tasksUntil = Math.min(run.to.getTime(), started);
  const margin = (thresholds.attemptTtlSeconds + thresholds.attemptTtlMarginSeconds) * SECOND;
  const operationsUntil = Math.min(run.to.getTime() + margin, started);
  const within = (at: number, until: number) => at >= from && at < until;
  return {
    tasks: plan.filter((planned) => within(planned.createdAt.getTime(), tasksUntil)).length,
    operations: operations.filter((operation) =>
      within(Date.parse(operation.registeredAt), operationsUntil),
    ).length,
  };
}

/** Операция исполнителя без нашего задания: для импорта и как её видит сверка. */
function foreignOperation(
  planned: PlannedForeign,
  input: DemoInput,
  random: SeededRandom,
  nextPaymentDocument: () => string,
): { operation: EmulatorOperation; state: ExecutorState } {
  const registered = planned.registeredAt.getTime();
  const registeredAt = planned.registeredAt.toISOString();
  const operationKey = random.uuidV7(planned.registeredAt);
  const common = {
    operationKey,
    recipient: { code: planned.recipient.code, name: planned.recipient.name },
    amountKopecks: planned.amountKopecks,
    purpose: planned.purpose,
    registeredAt,
    attempts: [
      {
        attemptId: random.uuidV7(planned.registeredAt),
        attemptNumber: 1,
        expiresAt: new Date(registered + input.thresholds.attemptTtlSeconds * SECOND).toISOString(),
        receivedAt: registeredAt,
        outcome: 'registered' as const,
      },
    ],
  };
  if (planned.discrepancy.story === 'foreignAccepted') {
    const info: ExecutorInfo = { kind: 'receipt', seq: 1 };
    return {
      operation: { ...common, state: 'accepted', executeAt: null },
      state: {
        info,
        raw: {
          operationKey,
          state: 'accepted',
          lastMessageNumber: 1,
          registeredAt,
          result: null,
          rejection: null,
        },
        executionCount: 0,
      },
    };
  }
  const executedAt = new Date(
    registered + input.executor.executionDelaySeconds * SECOND + Math.round(random.between(0, 900)),
  );
  const result = {
    paymentDocumentNumber: nextPaymentDocument(),
    executedAt: executedAt.toISOString(),
  };
  return {
    operation: { ...common, state: 'executed', result, executionCount: 1 },
    state: {
      info: { kind: 'result', seq: 2, paymentDocument: result.paymentDocumentNumber, executedAt },
      raw: {
        operationKey,
        state: 'executed',
        lastMessageNumber: 2,
        registeredAt,
        result,
        rejection: null,
      },
      executionCount: 1,
    },
  };
}

/**
 * Сообщения исполнителя с ключом операции, которой у приложения нет. Последние — разобраны
 * оператором с комментарием.
 */
function addUnknownKeyMessages(rows: DemoRows, input: DemoInput, random: SeededRandom): void {
  const now = input.now.getTime();
  const { unknownKeyMessages, unknownKeyMessagesResolved } = DEMO_SCENARIOS;
  for (let i = 0; i < unknownKeyMessages + unknownKeyMessagesResolved; i += 1) {
    const resolved = i >= unknownKeyMessages;
    const at = new Date(Math.round(now - random.between(resolved ? 1 * DAY : 1 * HOUR, 3 * DAY)));
    const operationKey = random.uuidV7(new Date(at.getTime() - 5 * MINUTE));
    const messageId = rows.id('message');
    const message = {
      id: messageId,
      source: 'message' as const,
      received_at: at,
      body: JSON.stringify({
        operationKey,
        messageNumber: 1,
        kind: 'receipt',
        receipt: { registeredAt: new Date(at.getTime() - 400).toISOString() },
      }),
      operation_key: operationKey,
      task_number: null,
      parse_result: 'unknown_key' as const,
    };
    rows.executorMessages.push(message);
    rows.auditLog.push({
      id: rows.id('audit'),
      at,
      actor_id: null,
      action: 'message',
      object: 'executor_message',
      task_number: null,
      task_version: null,
      message_id: messageId,
      summary: unparsedMessageSummary('unknown_key'),
      reason: null,
      details: { messageId, operationKey, parseResult: 'unknown_key' },
    });
    if (!resolved) continue;
    const resolvedAt = new Date(Math.round(at.getTime() + random.between(1 * HOUR, 5 * HOUR)));
    const operatorId = random.pick(input.operators).id;
    Object.assign(message, {
      resolved_by: operatorId,
      resolved_at: resolvedAt,
      resolution_comment: RESOLUTIONS.unknownKey,
    });
    rows.auditLog.push({
      id: rows.id('audit'),
      at: resolvedAt,
      actor_id: operatorId,
      action: 'resolved',
      object: 'executor_message',
      task_number: null,
      task_version: null,
      message_id: messageId,
      summary: unparsedResolvedSummary('message'),
      reason: RESOLUTIONS.unknownKey,
      details: { messageId, source: 'message', parseResult: 'unknown_key', operationKey },
    });
  }
}

/** Момент в прошлом, чаще в рабочие часы по Москве и в будни. */
function businessMoment(random: SeededRandom, now: number, minAgo: number, maxAgo: number): Date {
  for (let tries = 0; tries < 200; tries += 1) {
    const at = Math.round(now - random.between(minAgo, maxAgo));
    const moscow = new Date(at + 3 * HOUR);
    const hour = moscow.getUTCHours();
    const weekend = moscow.getUTCDay() === 0 || moscow.getUTCDay() === 6;
    const weight =
      (hour >= 9 && hour < 19 ? 1 : hour >= 7 && hour < 22 ? 0.2 : 0.03) * (weekend ? 0.15 : 1);
    if (random.chance(weight)) return new Date(at);
  }
  return new Date(Math.round(now - minAgo));
}

/** Сумма выплаты: от 1 500 до 450 000 ₽, чаще небольшие, часть — круглые. */
function typicalAmount(random: SeededRandom): number {
  const rubles = Math.exp(random.between(Math.log(1_500), Math.log(450_000)));
  const whole = random.chance(0.55) ? Math.round(rubles / 100) * 100 : Math.round(rubles);
  return whole * 100 + (random.chance(0.25) ? random.int(1, 99) : 0);
}

function purposeFor(createdAt: Date, random: SeededRandom): string {
  const earlier = new Date(createdAt.getTime() - random.between(2 * DAY, 40 * DAY));
  const date = earlier.toLocaleDateString('ru-RU', { timeZone: 'Europe/Moscow' });
  const month = MONTHS[earlier.getUTCMonth()] ?? 'месяц';
  const n = random.int(12, 4_800);
  const templates = [
    `Оплата по договору № ${n}/${String(earlier.getUTCFullYear()).slice(2)} от ${date}`,
    `Оплата по счёту № ${n} от ${date}`,
    `Выплата по акту выполненных работ № ${n} от ${date}`,
    `Возмещение командировочных расходов по авансовому отчёту № ${n}`,
    `Вознаграждение по договору ГПХ № ${n} за ${month}`,
    `Оплата поставки по товарной накладной № ${n} от ${date}`,
    `Возврат обеспечительного платежа по договору № ${n}`,
    `Оплата транспортных услуг по заявке № ${n}`,
    `Компенсация расходов на связь за ${month}`,
    `Аванс по договору подряда № ${n} от ${date}`,
  ];
  return random.pick(templates);
}

function shuffled<T>(items: readonly T[], random: SeededRandom): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = random.int(0, i);
    [result[i], result[j]] = [result[j] as T, result[i] as T];
  }
  return result;
}
