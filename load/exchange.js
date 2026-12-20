/**
 * Поток созданий заданий (уровень 6, ADR-0022): обмен с исполнителем под нагрузкой.
 *
 * Инициаторы создают задания с постоянной частотой (`RATE` в минуту). Фоновые процессы (в compose
 * их два) доставляют задания эмулятору, он исполняет их с демо-задержкой и присылает квитанцию
 * и результат. Сценарий не ждёт итога в итерации: после прогона `teardown` ждёт, пока все задания
 * прогона дойдут до итога, и меряет время по моментам из карточки оператора:
 *
 * - до квитанции — от создания до квитанции: подхват фоновым процессом и попытка;
 * - до «Выполнено» — от создания до «Выполнено»: весь путь вместе с задержкой исполнения;
 * - доставка результата — от исполнения у исполнителя до «Выполнено» у нас.
 *
 * Итог обмена проверяется по приложению и эмулятору (ADR-0022): каждое задание, созданное
 * с ответом 201, нашлось среди заданий прогона; у каждой операции прогона счётчик исполнений равен 1;
 * у исполнителя нет операций прогона без задания. Иначе прогон падает (код 99).
 *
 * Запуск из корня репозитория: `npm run load:k6:exchange` (см. `load/README.md`). Итог — в выводе
 * и в `load/results/exchange.md`.
 */
import { check, fail, sleep } from 'k6';
import http from 'k6/http';
import { Counter, Rate, Trend } from 'k6/metrics';
import {
  accountOf,
  BASE_URL,
  countOf,
  EMULATOR_URL,
  INITIATORS,
  ms,
  OPERATORS,
  percent,
  pick,
  randomInt,
  rateOf,
  routeSet,
  serviceSession,
  signIn,
  totalsLines,
  uuid,
  writeSummary,
} from './lib/common.js';

/** Заданий в минуту. */
const RATE = Number(__ENV.RATE || 60);
const DURATION = __ENV.DURATION || '3m';
/** Задержка исполнения эмулятора, под которую заданы пороги; сверяется с пультом в `setup`. */
const EXECUTION_DELAY_SECONDS = Number(__ENV.EXECUTION_DELAY_SECONDS || 10);
/** Сколько после прогона ждать, пока задания прогона дойдут до итога. */
const SETTLE_SECONDS = Number(__ENV.SETTLE_SECONDS || 120);
/** Состояния, из которых задание ещё уйдёт само: обмен не закончен. */
const IN_FLIGHT = ['sending', 'accepted'];
/** Пульт эмулятора отдаёт не больше 1000 операций за запрос, новые первыми. */
const CONSOLE_LIMIT = 1000;

const ROUTES = routeSet({
  login: { name: 'POST /api/auth/login', kind: 'auth', p95: 1000 },
  create_task: { name: 'POST /api/initiator/tasks', kind: 'write', p95: 1000 },
});
const { params } = ROUTES;

/** Моменты обмена по карточке оператора, мс. */
const toReceipt = new Trend('exchange_to_receipt', true);
const toDone = new Trend('exchange_to_done', true);
const resultLag = new Trend('exchange_result_lag', true);
/** Попыток доставки на задание: больше одной — были временные сбои. */
const attempts = new Trend('exchange_attempts');
/** Задание прогона дошло до «Выполнено». */
const done = new Rate('exchange_done');
/** У операции задания на эмуляторе: исполнена, счётчик исполнений ровно 1. */
const executedOnce = new Rate('exchange_executed_once');
/** Операции у исполнителя с меткой прогона, но без задания прогона у нас. */
const strayOperations = new Counter('exchange_stray_operations');
const created = new Counter('exchange_created');
const runTasks = new Counter('exchange_run_tasks');
/**
 * Задания, созданные с ответом 201, но не найденные среди заданий прогона: +1 на каждый ответ 201,
 * после прогона −1 на каждое найденное задание. Не ноль — задание потеряно или лишнее.
 */
const lostTasks = new Counter('exchange_lost_tasks');
const runOperations = new Counter('exchange_run_operations');
const expectedRejections = new Counter('expected_rejections');

const perSecond = RATE / 60;

export const options = {
  scenarios: {
    creations: {
      // Открытая модель: задания создаются с заданной частотой, как бы ни отвечал стенд.
      executor: 'constant-arrival-rate',
      exec: 'create',
      rate: RATE,
      timeUnit: '1m',
      duration: DURATION,
      preAllocatedVUs: Math.max(3, Math.ceil(perSecond)),
      maxVUs: Math.max(10, Math.ceil(perSecond * 5)),
    },
  },
  // Вход один раз на виртуального пользователя: cookie сессии живёт между итерациями.
  noCookiesReset: true,
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max', 'count'],
  teardownTimeout: `${SETTLE_SECONDS + 300}s`,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
    ...ROUTES.thresholds,
    // Пороги — от циклов стенда: фоновый процесс берёт задания раз в 1 с, эмулятор исполняет
    // и отправляет сообщения раз в 1 с. На свободном стенде квитанция — до ~1 с после создания,
    // результат — до ~1 с после исполнения, всё вместе — задержка + до ~3 с; запас — 2 с.
    exchange_to_receipt: ['p(95)<3000'],
    exchange_result_lag: ['p(95)<3000'],
    exchange_to_done: [`p(95)<${(EXECUTION_DELAY_SECONDS + 5) * 1000}`],
    exchange_done: ['rate==1'],
    exchange_executed_once: ['rate==1'],
    exchange_stray_operations: ['count==0'],
    exchange_run_tasks: ['count>0'],
    exchange_lost_tasks: ['count==0'],
  },
};

// ── Подготовка ─────────────────────────────────────────────────────────────

export function setup() {
  const api = serviceSession('setup');
  const emulatorSettings = api.get(`${EMULATOR_URL}/console/api/settings`);
  if (emulatorSettings.executionDelaySeconds !== EXECUTION_DELAY_SECONDS) {
    fail(
      `Задержка исполнения эмулятора ${emulatorSettings.executionDelaySeconds} с, а пороги заданы под ${EXECUTION_DELAY_SECONDS} с: задайте EXECUTION_DELAY_SECONDS`,
    );
  }
  api.login(INITIATORS[0]);
  // Только получатели, которых исполнитель не отклонит: каждое задание должно исполниться.
  const recipients = api
    .get('/api/recipients')
    .items.filter((r) => !emulatorSettings.blockedRecipientCodes.includes(r.code))
    .map((r) => r.id);
  api.logout();

  const now = Date.now();
  return {
    recipients,
    maxAmount: Math.min(9_999_999, emulatorSettings.amountLimitKopecks),
    // Метка прогона в назначении: по ней задания и операции прогона находятся после него.
    runTag: `k6-${now.toString(36)}`,
    // Начало прогона с запасом на расхождение часов хоста и контейнеров.
    listFrom: new Date(now - 5 * 60 * 1000).toISOString(),
  };
}

// ── Поток созданий ─────────────────────────────────────────────────────────

export function create(data) {
  signIn(accountOf(INITIATORS), params('login'));

  const res = http.post(
    `${BASE_URL}/api/initiator/tasks`,
    JSON.stringify({
      submissionKey: uuid(),
      recipientId: pick(data.recipients),
      // Разные суммы: та же сумма тому же получателю за 10 минут — «похожее задание» (409).
      amountKopecks: randomInt(100_000, data.maxAmount),
      purpose: `Нагрузка k6, обмен ${data.runTag}`,
      separateTask: false,
    }),
    params('create_task', {
      headers: { 'Content-Type': 'application/json' },
      responseCallback: http.expectedStatuses(201, 409),
    }),
  );
  check(res, { 'create_task: 201 или 409': (r) => r.status === 201 || r.status === 409 });
  if (res.status === 201) {
    created.add(1);
    lostTasks.add(1);
  }
  if (res.status === 409) expectedRejections.add(1);
}

// ── После прогона: итог каждого задания и проверка по эмулятору ────────────

/** Момент ISO в миллисекундах от начала эпохи. */
const epochMs = (iso) => new Date(iso).getTime();

/** Задания, созданные с `from`: номер и ключ операции, страницами по 100. */
function createdSince(api, from) {
  const tasks = [];
  for (let page = 1; ; page += 1) {
    const list = api.get(
      `/api/operator/tasks?from=${encodeURIComponent(from)}&size=100&sort=number&page=${page}`,
    );
    tasks.push(...list.items);
    if (tasks.length >= list.total || list.items.length === 0) return tasks;
  }
}

/** Карточки заданий прогона, дошедших до итога или нет за `SETTLE_SECONDS`. */
function settledRunCards(api, data) {
  const cards = new Map();
  for (const task of createdSince(api, data.listFrom)) {
    const card = api.get(`/api/operator/tasks/${task.number}`);
    if (card.purpose.includes(data.runTag)) cards.set(card.number, card);
  }
  const deadline = Date.now() + SETTLE_SECONDS * 1000;
  for (;;) {
    const pending = [...cards.values()].filter((card) => IN_FLIGHT.includes(card.status));
    if (pending.length === 0 || Date.now() > deadline) break;
    sleep(2);
    for (const card of pending)
      cards.set(card.number, api.get(`/api/operator/tasks/${card.number}`));
  }
  return [...cards.values()];
}

/** Операции исполнителя с меткой прогона; пульт отдаёт новые первыми, не больше 1000. */
function runOperationsOnEmulator(api, data) {
  const list = api.get(`${EMULATOR_URL}/console/api/operations?limit=${CONSOLE_LIMIT}`);
  const oldest = list.items[list.items.length - 1];
  if (
    list.total > list.items.length &&
    oldest &&
    epochMs(oldest.registeredAt) >= epochMs(data.listFrom)
  ) {
    fail('Операций прогона больше, чем отдаёт пульт за один запрос: уменьшите RATE или DURATION');
  }
  return list.items.filter((operation) => operation.purpose.includes(data.runTag));
}

export function teardown(data) {
  const api = serviceSession('verify');
  api.login(OPERATORS[0]);
  const cards = settledRunCards(api, data);
  runTasks.add(cards.length);
  lostTasks.add(-cards.length);

  for (const card of cards) {
    const isDone = card.status === 'done';
    done.add(isDone);
    attempts.add(card.journal.filter((entry) => entry.type === 'attempt').length);
    if (isDone) {
      // «Выполнено» — с момента, когда техническое состояние стало «Результат получен».
      toDone.add(epochMs(card.techStateSince) - epochMs(card.createdAt));
      resultLag.add(epochMs(card.techStateSince) - epochMs(card.result.executedAt));
      if (card.receiptAt !== null) {
        toReceipt.add(epochMs(card.receiptAt) - epochMs(card.createdAt));
      }
    }
    // Операции может не быть у исполнителя вовсе (404) — это тоже провал проверки.
    const res = http.get(`${EMULATOR_URL}/console/api/operations/${card.operationKey}`, {
      tags: { kind: 'verify' },
      responseCallback: http.expectedStatuses(200, 404),
    });
    const operation = res.status === 200 ? res.json() : null;
    executedOnce.add(
      operation !== null && operation.state === 'executed' && operation.executionCount === 1,
    );
  }

  const keys = new Set(cards.map((card) => card.operationKey));
  const operations = runOperationsOnEmulator(api, data);
  runOperations.add(operations.length);
  strayOperations.add(operations.filter((operation) => !keys.has(operation.operationKey)).length);
  api.logout();
}

// ── Итог ───────────────────────────────────────────────────────────────────

function trendRow(metrics, name, label) {
  const metric = metrics[name];
  const values = metric ? metric.values : {};
  const threshold = metric && metric.thresholds ? Object.keys(metric.thresholds).join(', ') : '—';
  return `| ${label} | ${values.count ?? 0} | ${ms(values.med)} | ${ms(values['p(95)'])} | ${ms(values['p(99)'])} | ${ms(values.max)} | ${threshold} |`;
}

function summaryText(data) {
  const { metrics } = data;
  const count = (name) => countOf(metrics, name);
  const rate = (name) => rateOf(metrics, name);
  const attemptValues = metrics.exchange_attempts ? metrics.exchange_attempts.values : {};
  const lines = [
    `# Поток созданий заданий — ${new Date().toISOString()}`,
    '',
    `Стенд: ${BASE_URL}, эмулятор ${EMULATOR_URL}. ${RATE} заданий в минуту, ${DURATION}; задержка исполнения ${EXECUTION_DELAY_SECONDS} с.`,
    '',
    '| Обмен, мс | Заданий | p50 | p95 | p99 | max | Порог |',
    '|---|--:|--:|--:|--:|--:|---|',
    trendRow(metrics, 'exchange_to_receipt', 'Создание → квитанция'),
    trendRow(metrics, 'exchange_to_done', 'Создание → «Выполнено»'),
    trendRow(metrics, 'exchange_result_lag', 'Исполнение → «Выполнено»'),
    '',
    ...ROUTES.table(metrics),
    '',
    `Создано заданий (ответ 201): ${count('exchange_created')}, ожидаемые отказы (409): ${count('expected_rejections')}. Заданий прогона в приложении: ${count('exchange_run_tasks')}, разница с созданными: ${count('exchange_lost_tasks')}. Операций прогона у исполнителя: ${count('exchange_run_operations')}, лишних операций: ${count('exchange_stray_operations')}.`,
    `«Выполнено»: ${percent(rate('exchange_done'))}. Исполнено ровно один раз (пульт эмулятора): ${percent(rate('exchange_executed_once'))}. Попыток на задание: медиана ${attemptValues.med ?? '—'}, максимум ${attemptValues.max ?? '—'}.`,
    ...totalsLines(metrics),
    '',
  ];
  return lines.join('\n');
}

export function handleSummary(data) {
  return writeSummary('exchange', summaryText(data), data);
}
