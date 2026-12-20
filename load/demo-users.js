/**
 * Короткий прогон на демо-стенде (уровень 6, ADR-0022): 20 пользователей работают с 5000
 * заданиями так же, как интерфейс.
 *
 * - Инициаторы (по умолчанию 15, по пять на каждую демо-учётную запись): «Мои задания» с
 *   фильтрами, карточка, счётчик «Требуют моего действия», изредка создание задания.
 * - Операторы (по умолчанию 5: трое под mironov, двое под belova): очередь, счётчики, «Все
 *   задания» с фильтрами и сортировкой, карточка.
 * - Открытая страница опрашивает API раз в 5 с, как `refetchInterval` интерфейса; счётчик
 *   навигации опрашивается на каждой странице.
 *
 * Ориентиры: p95 запросов на чтение меньше 300 мс, ошибок меньше 1 %. Отказ `409` при создании
 * (похожее задание) — ожидаемый ответ, он считается отдельно, а не ошибкой.
 *
 * Запуск из корня репозитория: `npm run load:k6` (см. `load/README.md`). Адрес стенда — `APP_URL`,
 * по умолчанию `http://localhost:${APP_PORT:-8080}`. Итог — в выводе и в `load/results/`.
 */
import { check, fail, sleep } from 'k6';
import execution from 'k6/execution';
import http from 'k6/http';
import { Counter } from 'k6/metrics';

const BASE_URL = __ENV.APP_URL || `http://localhost:${__ENV.APP_PORT || '8080'}`;
const DURATION = __ENV.DURATION || '4m';
const INITIATOR_VUS = Number(__ENV.INITIATOR_VUS || 15);
const OPERATOR_VUS = Number(__ENV.OPERATOR_VUS || 5);
const PASSWORD = __ENV.DEMO_PASSWORD || 'demo';
/** Период опроса открытой страницы, как `refetchInterval` интерфейса. */
const POLL_SECONDS = 5;
/** Доля посещений «Моих заданий», после которых инициатор создаёт задание. */
const CREATE_SHARE = Number(__ENV.CREATE_SHARE || 0.15);
const RESULTS_DIR = __ENV.RESULTS_DIR || 'load/results';

const INITIATORS = ['sokolova', 'lebedev', 'kovaleva'];
const OPERATORS = ['mironov', 'belova'];
const TASK_STATUSES = ['sending', 'accepted', 'done', 'rejected', 'closed'];
const TECH_STATES = [
  'awaiting_attempt',
  'stopped_format_error',
  'awaiting_result',
  'result_received',
  'rejection_received',
  'closed_without_receipt',
  'closed_with_receipt',
];
const SORTS = ['-updatedAt', 'updatedAt', '-number', 'number', '-amount', 'amount', 'status'];

/**
 * Маршруты API. `kind`: `read` — чтение, к нему относится ориентир p95; `write` — создание
 * задания; `auth` — вход (scrypt, медленный намеренно).
 */
const ROUTES = {
  login: { name: 'POST /api/auth/login', kind: 'auth' },
  initiator_list: { name: 'GET /api/initiator/tasks', kind: 'read' },
  initiator_card: { name: 'GET /api/initiator/tasks/{number}', kind: 'read' },
  initiator_counters: { name: 'GET /api/initiator/counters', kind: 'read' },
  recipients: { name: 'GET /api/recipients', kind: 'read' },
  create_task: { name: 'POST /api/initiator/tasks', kind: 'write' },
  operator_queue: { name: 'GET /api/operator/queue', kind: 'read' },
  operator_counters: { name: 'GET /api/operator/counters', kind: 'read' },
  operator_list: { name: 'GET /api/operator/tasks', kind: 'read' },
  operator_card: { name: 'GET /api/operator/tasks/{number}', kind: 'read' },
  operator_initiators: { name: 'GET /api/operator/initiators', kind: 'read' },
};

/** Ожидаемые отказы: не ошибка стенда, но считаются отдельно (по коду ответа). */
const expectedRejections = new Counter('expected_rejections');

/** Пороги по каждому маршруту нужны ещё и затем, чтобы k6 вывел его подметрики в итог. */
function routeThresholds() {
  const thresholds = {
    'http_req_duration{kind:read}': ['p(95)<300'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  };
  for (const [route, { kind }] of Object.entries(ROUTES)) {
    thresholds[`http_req_duration{route:${route}}`] = kind === 'read' ? ['p(95)<300'] : ['max>=0'];
    thresholds[`http_req_failed{route:${route}}`] = ['rate<0.01'];
  }
  return thresholds;
}

export const options = {
  scenarios: {
    initiators: {
      executor: 'constant-vus',
      exec: 'initiator',
      vus: INITIATOR_VUS,
      duration: DURATION,
      gracefulStop: '10s',
    },
    operators: {
      executor: 'constant-vus',
      exec: 'operator',
      vus: OPERATOR_VUS,
      duration: DURATION,
      gracefulStop: '10s',
    },
  },
  // Вход один раз на виртуального пользователя: cookie сессии живёт между итерациями.
  noCookiesReset: true,
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max', 'count'],
  thresholds: routeThresholds(),
};

// ── Общие помощники ────────────────────────────────────────────────────────

const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
const pick = (items) => items[Math.floor(Math.random() * items.length)];
const chance = (share) => Math.random() < share;

function pickSome(items, max) {
  const shuffled = [...items].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, randomInt(1, max));
}

/** UUID v4 для ключа отправки формы (ADR-0003). */
function uuid() {
  const hex = [...Array(32)].map(() => Math.floor(Math.random() * 16).toString(16));
  hex[12] = '4';
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const s = hex.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/** Строка запроса как у `URLSearchParams` интерфейса: массив — повтор параметра. */
function queryString(params) {
  const parts = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(item))}`);
    }
  }
  return parts.join('&');
}

/** Период за последние `days` дней: от начала первого дня до начала завтрашнего (UTC). */
function lastDays(days) {
  const startOfToday = new Date();
  startOfToday.setUTCHours(0, 0, 0, 0);
  const day = 24 * 60 * 60 * 1000;
  return {
    from: new Date(startOfToday.getTime() - (days - 1) * day).toISOString(),
    to: new Date(startOfToday.getTime() + day).toISOString(),
  };
}

function params(route, extra = {}) {
  return { tags: { name: ROUTES[route].name, route, kind: ROUTES[route].kind }, ...extra };
}

function getJson(route, path) {
  const res = http.get(`${BASE_URL}${path}`, params(route));
  check(res, { [`${route}: 200`]: (r) => r.status === 200 });
  return res.status === 200 ? res.json() : null;
}

/** Несколько запросов одной волной — так их шлёт браузер при открытии страницы. */
function getJsonBatch(requests) {
  const responses = http.batch(
    requests.map(([route, path]) => ['GET', `${BASE_URL}${path}`, null, params(route)]),
  );
  return responses.map((res, i) => {
    const route = requests[i][0];
    check(res, { [`${route}: 200`]: (r) => r.status === 200 });
    return res.status === 200 ? res.json() : null;
  });
}

/** Страница открыта `ticks` периодов опроса: каждые 5 с от открытия — запросы `poll`. */
function stay(ticks, poll) {
  const openedAt = Date.now();
  for (let tick = 1; tick <= ticks; tick += 1) {
    const wait = openedAt + tick * POLL_SECONDS * 1000 - Date.now();
    if (wait > 0) sleep(wait / 1000);
    poll();
  }
}

/** Вход один раз на виртуального пользователя; первые входы разнесены на 5 с (scrypt). */
const session = { login: null };

function signIn(login) {
  if (session.login === login) return;
  sleep(Math.random() * 5);
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ login, password: PASSWORD }),
    params('login', { headers: { 'Content-Type': 'application/json' } }),
  );
  if (!check(res, { 'login: 200': (r) => r.status === 200 })) {
    fail(`Вход ${login} не удался: ${res.status} ${res.body}`);
  }
  session.login = login;
}

// ── Подготовка: справочники для фильтров и формы ──────────────────────────

export function setup() {
  const jar = http.cookieJar();
  const login = (name) => {
    jar.clear(BASE_URL);
    const res = http.post(
      `${BASE_URL}/api/auth/login`,
      JSON.stringify({ login: name, password: PASSWORD }),
      { headers: { 'Content-Type': 'application/json' }, tags: { kind: 'setup' } },
    );
    if (res.status !== 200) fail(`Стенд ${BASE_URL} не пускает ${name}: ${res.status}`);
  };
  const get = (path) => {
    const res = http.get(`${BASE_URL}${path}`, { tags: { kind: 'setup' } });
    if (res.status !== 200) fail(`${path}: ${res.status}`);
    return res.json();
  };

  login(INITIATORS[0]);
  const recipients = get('/api/recipients').items;
  login(OPERATORS[0]);
  const initiators = get('/api/operator/initiators').items;
  const sample = get('/api/operator/tasks?size=100&sort=-updatedAt').items;
  jar.clear(BASE_URL);

  if (sample.length === 0) fail('На стенде нет заданий: нужен демо-профиль');
  return {
    recipients: recipients.map((r) => ({ id: r.id, name: r.name, code: r.code })),
    initiatorIds: initiators.map((i) => i.id),
    operationKeys: sample.map((t) => t.operationKey),
  };
}

// ── Инициатор ──────────────────────────────────────────────────────────────

/** Фильтры «Моих заданий»: чаще всего без них, иначе — как их выставляет человек. */
function initiatorListQuery(data, knownNumbers) {
  const query = { page: 1, size: 25, sort: '-updatedAt' };
  const variant = randomInt(1, 10);
  if (variant === 2) query.status = pickSome(TASK_STATUSES, 2);
  if (variant === 3) query.needsAction = 'true';
  if (variant === 4) query.q = pick(data.recipients).name.slice(0, randomInt(3, 6));
  if (variant === 5 && knownNumbers.length > 0) query.q = `№ ${pick(knownNumbers)}`;
  if (variant === 6) Object.assign(query, lastDays(pick([1, 7, 30])));
  if (variant === 7) query.sort = pick(SORTS);
  if (variant === 8) query.page = randomInt(2, 10);
  if (variant === 9) query.size = pick([50, 100]);
  if (variant === 10) {
    query.status = ['done'];
    Object.assign(query, lastDays(7));
    query.sort = pick(SORTS);
  }
  return queryString(query);
}

function createTask(data) {
  // Форма: справочник целиком, затем поиск по набранным буквам.
  getJson('recipients', '/api/recipients');
  const recipient = pick(data.recipients);
  getJson('recipients', `/api/recipients?${queryString({ q: recipient.name.slice(0, 4) })}`);

  const res = http.post(
    `${BASE_URL}/api/initiator/tasks`,
    JSON.stringify({
      submissionKey: uuid(),
      recipientId: recipient.id,
      // Разные суммы: та же сумма тому же получателю за 10 минут — «похожее задание» (409).
      amountKopecks: randomInt(100_000, 9_999_999),
      purpose: `Нагрузочная проверка k6, пользователь ${execution.vu.idInTest}`,
      separateTask: false,
    }),
    params('create_task', {
      headers: { 'Content-Type': 'application/json' },
      responseCallback: http.expectedStatuses(200, 201, 409),
    }),
  );
  check(res, { 'create_task: 201 или 409': (r) => [200, 201, 409].includes(r.status) });
  if (res.status === 409) {
    expectedRejections.add(1, { route: 'create_task', code: String(res.json('code')) });
    return null;
  }
  return res.status === 201 || res.status === 200 ? res.json('number') : null;
}

export function initiator(data) {
  const login = INITIATORS[(execution.vu.idInTest - 1) % INITIATORS.length];
  signIn(login);

  // «Мои задания»: список и счётчик навигации, затем опрос раз в 5 с.
  const listPath = `/api/initiator/tasks?${initiatorListQuery(data, [])}`;
  const [list] = getJsonBatch([
    ['initiator_list', listPath],
    ['initiator_counters', '/api/initiator/counters'],
  ]);
  stay(randomInt(2, 4), () =>
    getJsonBatch([
      ['initiator_list', listPath],
      ['initiator_counters', '/api/initiator/counters'],
    ]),
  );
  let rows = list ? list.items : [];

  // Другой фильтр или страница — ещё немного на списке.
  const numbers = rows.map((row) => row.number);
  const otherPath = `/api/initiator/tasks?${initiatorListQuery(data, numbers)}`;
  const other = getJson('initiator_list', otherPath);
  if (other && other.items.length > 0) rows = other.items;
  stay(randomInt(1, 2), () =>
    getJsonBatch([
      ['initiator_list', otherPath],
      ['initiator_counters', '/api/initiator/counters'],
    ]),
  );

  // Карточка задания из списка.
  let cardNumber = rows.length > 0 ? pick(rows).number : null;
  if (chance(CREATE_SHARE)) cardNumber = createTask(data) ?? cardNumber;
  if (cardNumber === null) return;
  const cardPath = `/api/initiator/tasks/${cardNumber}`;
  getJson('initiator_card', cardPath);
  stay(randomInt(2, 4), () =>
    getJsonBatch([
      ['initiator_card', cardPath],
      ['initiator_counters', '/api/initiator/counters'],
    ]),
  );
}

// ── Оператор ───────────────────────────────────────────────────────────────

/** Фильтры и сортировка «Всех заданий». */
function operatorListQuery(data) {
  const query = { page: 1, size: 25, sort: '-updatedAt' };
  const variant = randomInt(1, 12);
  if (variant === 2) query.status = pickSome(TASK_STATUSES, 2);
  if (variant === 3) query.techState = pickSome(TECH_STATES, 3);
  if (variant === 4) query.initiatorId = pick(data.initiatorIds);
  if (variant === 5) query.recipient = pick(data.recipients).name.slice(0, randomInt(3, 6));
  if (variant === 6) query.closedByOperator = 'true';
  if (variant === 7) Object.assign(query, lastDays(pick([1, 7, 30])));
  if (variant === 8) query.sort = pick(SORTS);
  if (variant === 9) query.page = randomInt(2, 40);
  if (variant === 10) query.operationKey = pick(data.operationKeys);
  if (variant === 11) {
    query.initiatorId = pick(data.initiatorIds);
    query.status = ['rejected', 'closed'];
    query.sort = pick(SORTS);
  }
  if (variant === 12) {
    query.techState = ['result_received'];
    Object.assign(query, lastDays(7));
    query.sort = pick(SORTS);
    query.size = pick([50, 100]);
  }
  return queryString(query);
}

export function operator(data) {
  const login = OPERATORS[(execution.vu.idInTest - 1) % OPERATORS.length];
  signIn(login);

  // Очередь: группы и счётчики, опрос раз в 5 с.
  const [queue] = getJsonBatch([
    ['operator_queue', '/api/operator/queue'],
    ['operator_counters', '/api/operator/counters'],
  ]);
  stay(randomInt(2, 4), () =>
    getJsonBatch([
      ['operator_queue', '/api/operator/queue'],
      ['operator_counters', '/api/operator/counters'],
    ]),
  );
  const queued = queue
    ? queue.groups.flatMap((group) => group.items.filter((item) => item.task !== null))
    : [];

  // Карточка из очереди — в половине посещений.
  if (queued.length > 0 && chance(0.5)) {
    const cardPath = `/api/operator/tasks/${pick(queued).task.number}`;
    getJson('operator_card', cardPath);
    stay(randomInt(1, 3), () =>
      getJsonBatch([
        ['operator_card', cardPath],
        ['operator_counters', '/api/operator/counters'],
      ]),
    );
  }

  // «Все задания»: список инициаторов для фильтра, список с фильтрами, опрос.
  const listPath = `/api/operator/tasks?${operatorListQuery(data)}`;
  const [, list] = getJsonBatch([
    ['operator_initiators', '/api/operator/initiators'],
    ['operator_list', listPath],
    ['operator_counters', '/api/operator/counters'],
  ]);
  stay(randomInt(1, 3), () =>
    getJsonBatch([
      ['operator_list', listPath],
      ['operator_counters', '/api/operator/counters'],
    ]),
  );
  let rows = list ? list.items : [];

  // Другой фильтр или сортировка.
  const otherPath = `/api/operator/tasks?${operatorListQuery(data)}`;
  const other = getJson('operator_list', otherPath);
  if (other && other.items.length > 0) rows = other.items;
  stay(randomInt(1, 2), () =>
    getJsonBatch([
      ['operator_list', otherPath],
      ['operator_counters', '/api/operator/counters'],
    ]),
  );

  // Карточка из списка.
  if (rows.length === 0) return;
  const cardPath = `/api/operator/tasks/${pick(rows).number}`;
  getJson('operator_card', cardPath);
  stay(randomInt(2, 3), () =>
    getJsonBatch([
      ['operator_card', cardPath],
      ['operator_counters', '/api/operator/counters'],
    ]),
  );
}

// ── Итог ───────────────────────────────────────────────────────────────────

const ms = (value) => (value === undefined ? '—' : value.toFixed(1));
const percent = (rate) => (rate === undefined ? '—' : `${(rate * 100).toFixed(2)} %`);

function routeRows(metrics) {
  return Object.entries(ROUTES).map(([route, { name, kind }]) => {
    const duration = metrics[`http_req_duration{route:${route}}`];
    const failed = metrics[`http_req_failed{route:${route}}`];
    const values = duration ? duration.values : {};
    return {
      name,
      kind,
      count: values.count ?? 0,
      p50: values.med,
      p95: values['p(95)'],
      p99: values['p(99)'],
      max: values.max,
      failed: failed ? failed.values.rate : undefined,
    };
  });
}

/** Невыполненные пороги: `метрика: условие`. */
function failedThresholds(metrics) {
  const failed = [];
  for (const [name, metric] of Object.entries(metrics)) {
    for (const [condition, result] of Object.entries(metric.thresholds || {})) {
      if (!result.ok) failed.push(`${name}: ${condition}`);
    }
  }
  return failed;
}

function summaryText(data) {
  const { metrics } = data;
  const failed = failedThresholds(metrics);
  const rows = routeRows(metrics).filter((row) => row.count > 0);
  const read = metrics['http_req_duration{kind:read}'].values;
  const rejected = metrics.expected_rejections ? metrics.expected_rejections.values.count : 0;
  const header = '| Маршрут | Вид | Запросов | p50, мс | p95, мс | p99, мс | max, мс | Ошибок |';
  const lines = [
    `# Короткий прогон k6 — ${new Date().toISOString()}`,
    '',
    `Стенд: ${BASE_URL}. Пользователи: ${INITIATOR_VUS} инициаторов, ${OPERATOR_VUS} операторов, ${DURATION}.`,
    '',
    header,
    '|---|---|--:|--:|--:|--:|--:|--:|',
    ...rows.map(
      (row) =>
        `| ${row.name} | ${row.kind} | ${row.count} | ${ms(row.p50)} | ${ms(row.p95)} | ${ms(row.p99)} | ${ms(row.max)} | ${percent(row.failed)} |`,
    ),
    '',
    `Чтение всего: ${read.count} запросов, p50 ${ms(read.med)} мс, p95 ${ms(read['p(95)'])} мс, p99 ${ms(read['p(99)'])} мс (ориентир p95 < 300 мс).`,
    `Запросов всего: ${metrics.http_reqs.values.count} (${metrics.http_reqs.values.rate.toFixed(2)} в секунду).`,
    `Ошибки: ${percent(metrics.http_req_failed.values.rate)} (ориентир < 1 %). Ожидаемые отказы (409 при создании): ${rejected}.`,
    `Проверки: ${percent(metrics.checks.values.rate)} пройдено.`,
    failed.length === 0
      ? 'Пороги: все выполнены.'
      : `Пороги не выполнены (${failed.length}): ${failed.join('; ')}.`,
    '',
  ];
  return lines.join('\n');
}

export function handleSummary(data) {
  const text = summaryText(data);
  return {
    stdout: `\n${text}\n`,
    [`${RESULTS_DIR}/summary.md`]: text,
    [`${RESULTS_DIR}/summary.json`]: JSON.stringify(data, null, 2),
  };
}
