import type { RuleThresholds } from '../rules/index.js';
import { DemoRows, type FirstIds } from './demo-rows.js';
import { SeededRandom } from './random.js';
import {
  type ExecutorBehavior,
  type OperatorClose,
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
  /** Сообщения с незнакомым ключом операции. Это не задания. */
  unknownKeyMessages: 2,
} as const;

type Scenario =
  | 'done'
  | 'corrected'
  | Exclude<
      keyof typeof DEMO_SCENARIOS,
      'rejectedBlocked' | 'rejectedOverLimit' | 'unknownKeyMessages'
    >
  | 'rejected';

interface PlannedTask {
  scenario: Scenario;
  createdAt: Date;
  initiatorId: number;
  recipient: { id: number; code: string; name: string };
  amountKopecks: number;
  purpose: string;
  rejection?: Rejection;
  replaces?: PlannedTask;
  number?: number;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Доли заданий трёх инициаторов. */
const INITIATOR_SHARES = [0.45, 0.35, 0.2];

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
  const plan = planTasks(input, random);
  const rows = new DemoRows(input.firstIds);
  const now = input.now.getTime();
  const delay = input.executor.executionDelaySeconds * SECOND;
  const stories = new Map<PlannedTask, TaskStory>();
  let paymentDocument = 100_000;

  for (const planned of plan) {
    const number = rows.taskNumber();
    planned.number = number;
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
    stories.set(planned, story);
    if (planned.replaces !== undefined) {
      stories.get(planned.replaces)?.replacedBy(planned.createdAt, number);
    }

    const created = planned.createdAt.getTime();
    const usual = () => delay + Math.round(random.between(0, 900));
    const at = (ms: number) => new Date(Math.round(ms));
    const operator = () => random.pick(input.operators).id;
    let behavior: ExecutorBehavior = { executeAfterMs: usual() };
    let until = input.now;
    let close: OperatorClose | undefined;

    switch (planned.scenario) {
      case 'done':
      case 'corrected':
        break;
      case 'outage':
        behavior.outage = {
          from: at(created - random.between(0, 5 * MINUTE)),
          until: at(created + random.between(20 * SECOND, 6 * MINUTE)),
          failure: random.pick(['refused', 'unavailable', 'timeout'] as const),
        };
        break;
      case 'lostResponse':
        behavior.lostResponseOn = 1;
        break;
      case 'unparsedResponse':
        behavior.unparsedResponseOn = 1;
        break;
      case 'garbledResult':
        behavior.garbledResult = true;
        break;
      case 'rejected':
        behavior = { executeAfterMs: null, rejection: planned.rejection };
        break;
      case 'closedWithoutReceipt': {
        const closeAt = created + random.between(4 * MINUTE, 15 * MINUTE);
        close = {
          at: at(closeAt),
          operatorId: operator(),
          reason: random.pick(CLOSE_WITHOUT_RECEIPT),
        };
        behavior.outage = {
          from: at(created - random.between(0, 2 * MINUTE)),
          until: at(closeAt + random.between(5 * MINUTE, 40 * MINUTE)),
          failure: random.pick(['refused', 'unavailable', 'timeout'] as const),
        };
        break;
      }
      case 'closedWithReceipt':
        behavior = { executeAfterMs: null };
        close = {
          at: at(created + random.between(10 * MINUTE, 40 * MINUTE)),
          operatorId: operator(),
          reason: random.pick(CLOSE_WITH_RECEIPT),
        };
        break;
      case 'closedLateReceipt': {
        // Первая попытка дошла, но ответ потерян, и исполнитель пропал вместе с сообщениями.
        const closeAt = created + random.between(5 * MINUTE, 12 * MINUTE);
        const back = at(closeAt + random.between(15 * MINUTE, 40 * MINUTE));
        close = {
          at: at(closeAt),
          operatorId: operator(),
          reason: random.pick(CLOSE_WITHOUT_RECEIPT),
        };
        behavior = {
          executeAfterMs: null,
          lostResponseOn: 1,
          outage: { from: at(created + 2 * SECOND), until: back, failure: 'refused' },
          holdMessagesUntil: back,
        };
        break;
      }
      case 'closedLateResult':
        behavior = { executeAfterMs: Math.round(random.between(40 * MINUTE, 90 * MINUTE)) };
        close = {
          at: at(created + random.between(20 * MINUTE, 35 * MINUTE)),
          operatorId: operator(),
          reason: random.pick(CLOSE_WITH_RECEIPT),
        };
        break;
      case 'contradiction':
        behavior.contradiction = {
          at: at(created + random.between(5 * MINUTE, 60 * MINUTE)),
          rejection: CONTRADICTION,
        };
        break;
      case 'formatError':
        behavior.formatErrorOn = 1;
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
    }

    const operation = simulateTask(story, behavior, {
      until,
      close,
      timeoutMs: input.executorTimeoutMs,
      random,
      nextPaymentDocument: () => String(++paymentDocument),
    });
    if (operation !== null) rows.operations.push(operation);
  }

  for (const story of stories.values()) rows.tasks.push(story.taskRow());
  addUnknownKeyMessages(rows, input, random);
  return rows;
}

/** Задания с историями, содержанием и временем создания, по возрастанию времени создания. */
function planTasks(input: DemoInput, random: SeededRandom): PlannedTask[] {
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
  ];

  // Отказы — по правилам исполнителя: заблокированный получатель или сумма выше лимита.
  const blockedCount = blockedRecipients.length > 0 ? S.rejectedBlocked : 0;
  const rejected: PlannedTask[] = [
    ...many(blockedCount, () =>
      task('rejected', businessAgo(30 * MINUTE, 30 * DAY), {
        recipient: random.pick(blockedRecipients),
        rejection: { code: 'recipient_blocked', message: 'Получатель заблокирован исполнителем' },
      }),
    ),
    ...many(S.rejectedBlocked + S.rejectedOverLimit - blockedCount, () =>
      task('rejected', businessAgo(30 * MINUTE, 30 * DAY), {
        amountKopecks: Math.round((limit * random.between(1.05, 2.8)) / 100_000) * 100_000,
        rejection: {
          code: 'amount_over_limit',
          message: `Сумма выше лимита исполнителя: ${RUBLES.format(limit / 100)}`,
        },
      }),
    ),
  ];

  // Почти все отказы инициаторы уже заменили исправленными; свежие и редкие старые ждут их действия.
  const corrected: PlannedTask[] = [];
  for (const original of rejected) {
    const age = now - original.createdAt.getTime();
    if (age < 6 * HOUR || !random.chance(0.9)) continue;
    const createdAt = new Date(
      Math.round(
        Math.min(
          original.createdAt.getTime() + random.between(3 * MINUTE, 26 * HOUR),
          now - 20 * MINUTE,
        ),
      ),
    );
    corrected.push({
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
    });
  }

  const doneCount = DEMO_TASK_COUNT - special.length - rejected.length - corrected.length;
  const done = many(doneCount, () => task('done', businessAgo(15 * MINUTE, 30 * DAY)));

  return [...special, ...rejected, ...corrected, ...done]
    .map((planned, order) => ({ planned, order }))
    .sort(
      (a, b) => a.planned.createdAt.getTime() - b.planned.createdAt.getTime() || a.order - b.order,
    )
    .map(({ planned }) => planned);
}

/** Сообщения исполнителя с ключом операции, которой у приложения нет. */
function addUnknownKeyMessages(rows: DemoRows, input: DemoInput, random: SeededRandom): void {
  const now = input.now.getTime();
  for (let i = 0; i < DEMO_SCENARIOS.unknownKeyMessages; i += 1) {
    const at = new Date(Math.round(now - random.between(1 * HOUR, 3 * DAY)));
    const operationKey = random.uuidV7(new Date(at.getTime() - 5 * MINUTE));
    const messageId = rows.id('message');
    rows.executorMessages.push({
      id: messageId,
      source: 'message',
      received_at: at,
      body: JSON.stringify({
        operationKey,
        messageNumber: 1,
        kind: 'receipt',
        receipt: { registeredAt: new Date(at.getTime() - 400).toISOString() },
      }),
      operation_key: operationKey,
      task_number: null,
      parse_result: 'unknown_key',
    });
    rows.auditLog.push({
      id: rows.id('audit'),
      at,
      actor_id: null,
      action: 'message',
      object: 'executor_message',
      task_number: null,
      task_version: null,
      message_id: messageId,
      summary: 'Сообщение исполнителя: незнакомый ключ операции',
      reason: null,
      details: { messageId, operationKey, parseResult: 'unknown_key' },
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
