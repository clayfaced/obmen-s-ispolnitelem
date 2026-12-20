/**
 * Профиль 20 пользователей (уровень 6, ADR-0022): 20 человек работают с 5000 заданиями демо-данных
 * так же, как интерфейс. Профиль, пороги и их обоснование — `load/README.md`.
 *
 * - Инициаторы (по умолчанию 15, по пять на каждую демо-учётную запись): «Мои задания» с блоком
 *   «Требуют моего действия» и фильтрами, карточка, «Новое задание» и «Создать исправленное»,
 *   «Отчёт о выполнении».
 * - Операторы (по умолчанию 5: трое под mironov, двое под belova): очередь и быстрые действия в её
 *   строках, карточка (с очередью для «Следующее: № …»), «Все задания», «Неразобранные
 *   сообщения», «Сверка» с запуском, «Журнал действий».
 * - Каждый пользователь один раз открывает приложение (страница и сборка интерфейса, страница
 *   входа) и входит. Открытая страница опрашивает API раз в 5 с, как `refetchInterval`
 *   интерфейса, вместе со счётчиком навигации.
 *
 * Запуск из корня репозитория: `npm run load:k6` (см. `load/README.md`). Итог — в выводе
 * и в `load/results/demo-users.md`.
 */
import { check, fail, sleep } from 'k6';
import execution from 'k6/execution';
import http from 'k6/http';
import { Counter } from 'k6/metrics';
import {
  BASE_URL,
  chance,
  INITIATORS,
  lastDays,
  moscowDayStart,
  monthToDate,
  ms,
  OPERATORS,
  percent,
  pick,
  pickSome,
  POLL_SECONDS,
  postLogin,
  queryString,
  randomInt,
  READ_P95_MS,
  routeParams,
  routeTable,
  routeThresholds,
  serviceSession,
  thresholdsLine,
  uuid,
  writeSummary,
} from './lib/common.js';

const RAMP = __ENV.RAMP || '30s';
const DURATION = __ENV.DURATION || '5m';
const INITIATOR_VUS = Number(__ENV.INITIATOR_VUS || 15);
const OPERATOR_VUS = Number(__ENV.OPERATOR_VUS || 5);

/** Посещение инициатора после «Моих заданий»: создание задания, отчёт, иначе карточка. */
const CREATE_SHARE = Number(__ENV.CREATE_SHARE || 0.15);
const REPORT_SHARE = 0.15;
/** Доля созданий «Создать исправленное», если в блоке «Требуют моего действия» есть задания. */
const CORRECTED_SHARE = 0.3;
/** Посещение оператора: быстрое действие в строке очереди и карточка из очереди. */
const QUICK_ACTION_SHARE = 0.25;
const QUEUE_CARD_SHARE = 0.5;
/** Страница оператора после очереди: «Все задания», неразобранные, сверка, журнал. */
const OPERATOR_PAGES = [
  ['tasks', 0.55],
  ['unparsed', 0.15],
  ['reconciliation', 0.15],
  ['audit', 0.15],
];
/** Доля посещений «Сверки» с запуском сверки. */
const RECONCILIATION_START_SHARE = 0.3;
/**
 * Каждый оператор запускает сверку на втором посещении, чтобы запуск был в каждом прогоне,
 * а не выпадал случайно. Периоды разные: за сегодня, неделю и 30 дней (все демо-задания).
 */
const FORCED_RECONCILIATION_VISIT = 2;
const FORCED_RECONCILIATION_DAYS = [1, 7, 30];
/** Справочник получателей в интерфейсе свежий 5 мин (`staleTime`). */
const RECIPIENTS_STALE_MS = 5 * 60 * 1000;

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
const AUDIT_KINDS = [
  'retry_now',
  'closed',
  'resumed',
  'resolved',
  'reconciliation',
  'task_created',
  'replaced',
  'attempt',
  'status_query',
  'message',
  'receipt',
  'result',
  'rejection',
];
const QUICK_ACTION_PATHS = { query_state: 'query-state', retry_now: 'retry-now' };

/**
 * Маршруты. `kind`: `read` — чтение, к нему относится ориентир p95 < 300 мс; `write` — действие
 * человека; `auth` — вход (scrypt, медленный намеренно); `static` — страница и сборка интерфейса.
 * `p95` — свой порог маршрута, мс (у чтения — общий ориентир).
 */
const ROUTES = {
  app_page: { name: 'GET / (страница приложения)', kind: 'static' },
  app_assets: { name: 'GET /assets/* (сборка интерфейса)', kind: 'static', p95: 1000 },
  auth_me: { name: 'GET /api/auth/me (без сессии — 401)', kind: 'read' },
  demo_accounts: { name: 'GET /api/auth/demo-accounts', kind: 'read' },
  login: { name: 'POST /api/auth/login', kind: 'auth', p95: 1000 },
  initiator_list: { name: 'GET /api/initiator/tasks', kind: 'read' },
  initiator_card: { name: 'GET /api/initiator/tasks/{number}', kind: 'read' },
  initiator_counters: { name: 'GET /api/initiator/counters', kind: 'read' },
  initiator_report: { name: 'GET /api/initiator/report', kind: 'read' },
  recipients: { name: 'GET /api/recipients', kind: 'read' },
  create_task: { name: 'POST /api/initiator/tasks', kind: 'write', p95: 1000 },
  operator_queue: { name: 'GET /api/operator/queue', kind: 'read' },
  operator_counters: { name: 'GET /api/operator/counters', kind: 'read' },
  operator_list: { name: 'GET /api/operator/tasks', kind: 'read' },
  operator_card: { name: 'GET /api/operator/tasks/{number}', kind: 'read' },
  operator_initiators: { name: 'GET /api/operator/initiators', kind: 'read' },
  query_state: {
    name: 'POST /api/operator/tasks/{number}/query-state',
    kind: 'write',
    p95: 1000,
  },
  retry_now: { name: 'POST /api/operator/tasks/{number}/retry-now', kind: 'write', p95: 1000 },
  unparsed_messages: { name: 'GET /api/operator/unparsed-messages', kind: 'read' },
  reconciliation_runs: { name: 'GET /api/operator/reconciliations', kind: 'read' },
  reconciliation_run: { name: 'GET /api/operator/reconciliations/{id}', kind: 'read' },
  reconciliation_start: {
    name: 'POST /api/operator/reconciliations',
    kind: 'write',
    p95: 10000,
  },
  audit: { name: 'GET /api/operator/audit', kind: 'read' },
  audit_actors: { name: 'GET /api/operator/audit/actors', kind: 'read' },
};

/** Ожидаемые отказы (409, 422): не ошибка стенда, но считаются отдельно. */
const expectedRejections = new Counter('expected_rejections');
/** Создано исправленных заданий («Создать исправленное»). */
const correctedTasks = new Counter('corrected_tasks');

function users(exec, vus) {
  return {
    executor: 'ramping-vus',
    exec,
    startVUs: 0,
    // Разгон: люди приходят по одному, а не все в одну секунду; дальше — ровная работа.
    stages: [
      { duration: RAMP, target: vus },
      { duration: DURATION, target: vus },
    ],
    gracefulStop: '30s',
  };
}

/** Роли без пользователей (`INITIATOR_VUS=0`) в прогон не входят: k6 не принимает пустой сценарий. */
const scenarios = {};
if (INITIATOR_VUS > 0) scenarios.initiators = users('initiator', INITIATOR_VUS);
if (OPERATOR_VUS > 0) scenarios.operators = users('operator', OPERATOR_VUS);

export const options = {
  scenarios,
  // Вход один раз на виртуального пользователя: cookie сессии живёт между итерациями.
  noCookiesReset: true,
  summaryTrendStats: ['med', 'p(95)', 'p(99)', 'max', 'count'],
  setupTimeout: '2m',
  thresholds: {
    'http_req_duration{kind:read}': [`p(95)<${READ_P95_MS}`],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
    ...routeThresholds(ROUTES),
  },
};

// ── Запросы страниц ────────────────────────────────────────────────────────

const params = (route, extra) => routeParams(ROUTES, route, extra);

/** Запросы одной волной — так их шлёт браузер. `[маршрут, путь]`; отдаёт JSON или `null`. */
function fetchAll(requests) {
  if (requests.length === 0) return [];
  const responses = http.batch(
    requests.map(([route, path]) => ['GET', `${BASE_URL}${path}`, null, params(route)]),
  );
  return responses.map((res, i) => {
    const route = requests[i][0];
    check(res, { [`${route}: 200`]: (r) => r.status === 200 });
    return res.status === 200 ? res.json() : null;
  });
}

/**
 * Страница открыта `ticks` периодов опроса: запросы `open` одной волной при открытии, затем
 * каждые 5 с от открытия — `poll` (запросы страницы и счётчик навигации). Отдаёт ответы `open`.
 */
function holdPage({ open, poll, ticks }) {
  const opened = fetchAll(open);
  const openedAt = Date.now();
  for (let tick = 1; tick <= ticks; tick += 1) {
    const wait = openedAt + tick * POLL_SECONDS * 1000 - Date.now();
    if (wait > 0) sleep(wait / 1000);
    fetchAll(poll);
  }
  return opened;
}

/** Действие с ожидаемыми отказами: `409` и `422` считаются отдельно, а не ошибкой. */
function postAction(route, path, body, okStatus) {
  const res = http.post(
    `${BASE_URL}${path}`,
    JSON.stringify(body),
    params(route, {
      headers: { 'Content-Type': 'application/json' },
      responseCallback: http.expectedStatuses(okStatus, 409, 422),
    }),
  );
  check(res, {
    [`${route}: ${okStatus}, 409 или 422`]: (r) => [okStatus, 409, 422].includes(r.status),
  });
  if (res.status === 409 || res.status === 422) {
    expectedRejections.add(1, { route, code: String(res.json('code')) });
    return null;
  }
  return res.status === okStatus ? res.json() : null;
}

// ── Вход: приложение открывается один раз на пользователя ──────────────────

/** Что пользователь уже загрузил: сессия и данные, которые интерфейс держит в кэше. */
const session = {
  login: null,
  visits: 0,
  recipientsAt: 0,
  initiatorsLoaded: false,
  actorsLoaded: false,
};

/** Страница приложения, сборка интерфейса, затем страница входа: сессия и демо-учётные записи. */
function openApp() {
  const page = http.get(`${BASE_URL}/`, params('app_page'));
  check(page, { 'app_page: 200': (r) => r.status === 200 });
  const assets = [];
  const assetPattern = /(?:src|href)="(\/assets\/[^"]+)"/g;
  for (
    let match = assetPattern.exec(String(page.body));
    match;
    match = assetPattern.exec(String(page.body))
  ) {
    assets.push(match[1]);
  }
  const loaded = http.batch(
    assets.map((path) => ['GET', `${BASE_URL}${path}`, null, params('app_assets')]),
  );
  for (const res of loaded) check(res, { 'app_assets: 200': (r) => r.status === 200 });
  const [me, accounts] = http.batch([
    [
      'GET',
      `${BASE_URL}/api/auth/me`,
      null,
      params('auth_me', { responseCallback: http.expectedStatuses(401) }),
    ],
    ['GET', `${BASE_URL}/api/auth/demo-accounts`, null, params('demo_accounts')],
  ]);
  check(me, { 'auth_me: 401': (r) => r.status === 401 });
  check(accounts, { 'demo_accounts: 200': (r) => r.status === 200 });
}

function signIn(login) {
  if (session.login === login) return;
  openApp();
  sleep(randomInt(2, 5)); // человек выбирает учётную запись
  const res = postLogin(login, params('login'));
  if (!check(res, { 'login: 200': (r) => r.status === 200 })) {
    fail(`Вход ${login} не удался: ${res.status} ${res.body}`);
  }
  session.login = login;
}

// ── Подготовка: справочники для фильтров и формы ──────────────────────────

export function setup() {
  const api = serviceSession('setup');
  api.login(INITIATORS[0]);
  const recipients = api.get('/api/recipients').items;
  api.login(OPERATORS[0]);
  const initiators = api.get('/api/operator/initiators').items;
  const actors = api.get('/api/operator/audit/actors').items;
  const sample = api.get('/api/operator/tasks?size=100&sort=-updatedAt').items;
  api.logout();

  if (sample.length === 0) fail('На стенде нет заданий: нужен демо-профиль');
  return {
    recipients: recipients.map((r) => ({ id: r.id, name: r.name })),
    initiatorIds: initiators.map((i) => i.id),
    actorIds: actors.map((a) => a.id),
    operationKeys: sample.map((t) => t.operationKey),
    numbers: sample.map((t) => t.number),
  };
}

// ── Инициатор ──────────────────────────────────────────────────────────────

const INITIATOR_COUNTERS = ['initiator_counters', '/api/initiator/counters'];
/** Блок «Требуют моего действия» над таблицей: свой запрос, пока фильтр не включён. */
const NEEDS_ACTION_PANEL = ['initiator_list', '/api/initiator/tasks?needsAction=true'];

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
  return query;
}

/** Запросы страницы «Мои задания» с этим фильтром: список и блок, если он виден. */
function myTasksQueries(query) {
  const list = ['initiator_list', `/api/initiator/tasks?${queryString(query)}`];
  return query.needsAction ? [list] : [list, NEEDS_ACTION_PANEL];
}

function initiatorCard(number, { cached = false } = {}) {
  const card = ['initiator_card', `/api/initiator/tasks/${number}`];
  // Карточка из ответа на создание уже в кэше: сразу перечитывается только счётчик.
  holdPage({
    open: cached ? [INITIATOR_COUNTERS] : [card],
    poll: [card, INITIATOR_COUNTERS],
    ticks: randomInt(2, 4),
  });
}

/** «Новое задание» или «Создать исправленное»: форма, поиск получателя, отправка, карточка. */
function newTask(data, rejected) {
  const replaced = rejected.length > 0 && chance(CORRECTED_SHARE) ? pick(rejected) : null;
  const open = [];
  if (replaced !== null) open.push(['initiator_card', `/api/initiator/tasks/${replaced.number}`]);
  if (Date.now() - session.recipientsAt > RECIPIENTS_STALE_MS) {
    open.push(['recipients', '/api/recipients']);
    session.recipientsAt = Date.now();
  }
  fetchAll(open);

  // Человек набирает название получателя (поиск после паузы 250 мс), затем сумму и назначение;
  // всё это время навигация опрашивает счётчик.
  sleep(randomInt(2, 4));
  const recipient = pick(data.recipients);
  fetchAll([['recipients', `/api/recipients?${queryString({ q: recipient.name.slice(0, 4) })}`]]);
  holdPage({ open: [], poll: [INITIATOR_COUNTERS], ticks: randomInt(1, 3) });

  const card = postAction(
    'create_task',
    '/api/initiator/tasks',
    {
      submissionKey: uuid(),
      recipientId: recipient.id,
      // Разные суммы: та же сумма тому же получателю за 10 минут — «похожее задание» (409).
      amountKopecks: randomInt(100_000, 9_999_999),
      purpose: `Нагрузочная проверка k6, пользователь ${execution.vu.idInTest}`,
      separateTask: false,
      replacesNumber: replaced === null ? null : replaced.number,
    },
    201,
  );
  if (card === null) return;
  if (replaced !== null) correctedTasks.add(1);
  initiatorCard(card.number, { cached: true });
}

/** «Отчёт о выполнении»: текущий месяц, иногда другой период. Отчёт приходит целиком. */
function completionReport() {
  const report = (period) => ['initiator_report', `/api/initiator/report?${queryString(period)}`];
  const month = report(monthToDate());
  holdPage({ open: [month], poll: [month, INITIATOR_COUNTERS], ticks: randomInt(1, 3) });
  if (!chance(0.5)) return;
  const other = report(lastDays(pick([7, 30])));
  holdPage({ open: [other], poll: [other, INITIATOR_COUNTERS], ticks: randomInt(1, 2) });
}

export function initiator(data) {
  signIn(INITIATORS[(execution.vu.idInTest - 1) % INITIATORS.length]);

  // «Мои задания»: список, блок «Требуют моего действия» и счётчик, опрос раз в 5 с.
  const first = myTasksQueries(initiatorListQuery(data, []));
  const [list, panel] = holdPage({
    open: [...first, INITIATOR_COUNTERS],
    poll: [...first, INITIATOR_COUNTERS],
    ticks: randomInt(2, 4),
  });
  let rows = list ? list.items : [];
  const rejected = panel && first.length > 1 ? panel.items : [];

  // Другой фильтр, сортировка или страница — ещё немного на списке.
  const other = myTasksQueries(
    initiatorListQuery(
      data,
      rows.map((row) => row.number),
    ),
  );
  const [otherList] = holdPage({
    open: [other[0]],
    poll: [...other, INITIATOR_COUNTERS],
    ticks: randomInt(1, 2),
  });
  if (otherList && otherList.items.length > 0) rows = otherList.items;

  const roll = Math.random();
  if (roll < CREATE_SHARE) newTask(data, rejected);
  else if (roll < CREATE_SHARE + REPORT_SHARE) completionReport();
  else if (rows.length > 0) initiatorCard(pick(rows).number);
}

// ── Оператор ───────────────────────────────────────────────────────────────

const OPERATOR_COUNTERS = ['operator_counters', '/api/operator/counters'];
const OPERATOR_QUEUE = ['operator_queue', '/api/operator/queue'];

/** Фильтры и сортировка «Всех заданий». */
function operatorListQuery(data) {
  const query = { page: 1, size: 25, sort: '-updatedAt' };
  const variant = randomInt(1, 13);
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
  if (variant === 13) query.number = pick(data.numbers);
  return query;
}

/** Фильтры «Журнала действий». */
function auditQuery(data) {
  const query = { page: 1, size: 25 };
  const variant = randomInt(1, 6);
  if (variant === 2) query.actor = pick(['system', 'operators', 'initiators', ...data.actorIds]);
  if (variant === 3) query.kind = pickSome(AUDIT_KINDS, 3);
  if (variant === 4) Object.assign(query, lastDays(pick([1, 7])));
  if (variant === 5) query.page = randomInt(2, 10);
  if (variant === 6) {
    query.actor = 'operators';
    Object.assign(query, lastDays(30));
    query.size = 50;
  }
  return query;
}

/** Карточка оператора: карточка и очередь (причина в шапке, «Следующее: № …»). */
function operatorCard(number) {
  const card = ['operator_card', `/api/operator/tasks/${number}`];
  holdPage({
    open: [card, OPERATOR_QUEUE],
    poll: [card, OPERATOR_QUEUE, OPERATOR_COUNTERS],
    ticks: randomInt(1, 3),
  });
}

/** Быстрое действие в строке очереди с версией из строки; затем очередь и счётчики сразу. */
function quickAction(item) {
  const { action } = item.quickAction;
  const path = `/api/operator/tasks/${item.task.number}/${QUICK_ACTION_PATHS[action]}`;
  postAction(action, path, { version: item.task.version }, 200);
  fetchAll([OPERATOR_QUEUE, OPERATOR_COUNTERS]);
  sleep(randomInt(2, 4)); // итог в строке виден несколько секунд
}

function allTasks(data) {
  if (!session.initiatorsLoaded) {
    // Инициаторы для фильтра: интерфейс загружает их один раз за сессию.
    fetchAll([['operator_initiators', '/api/operator/initiators']]);
    session.initiatorsLoaded = true;
  }
  const list = ['operator_list', `/api/operator/tasks?${queryString(operatorListQuery(data))}`];
  const [first] = holdPage({
    open: [list],
    poll: [list, OPERATOR_COUNTERS],
    ticks: randomInt(1, 3),
  });
  let rows = first ? first.items : [];

  // Другой фильтр или сортировка.
  const other = ['operator_list', `/api/operator/tasks?${queryString(operatorListQuery(data))}`];
  const [second] = holdPage({
    open: [other],
    poll: [other, OPERATOR_COUNTERS],
    ticks: randomInt(1, 2),
  });
  if (second && second.items.length > 0) rows = second.items;
  if (rows.length > 0) operatorCard(pick(rows).number);
}

function unparsedMessages() {
  const page = (state) => [
    'unparsed_messages',
    `/api/operator/unparsed-messages?${queryString({ state, page: 1, size: 25 })}`,
  ];
  const unresolved = page('unresolved');
  holdPage({
    open: [unresolved, OPERATOR_COUNTERS],
    poll: [unresolved, OPERATOR_COUNTERS],
    ticks: randomInt(2, 3),
  });
  if (!chance(0.5)) return;
  const other = page(pick(['resolved', 'all']));
  holdPage({ open: [other], poll: [other, OPERATOR_COUNTERS], ticks: randomInt(1, 2) });
}

/**
 * «Сверка»: история запусков; иногда запуск сверки, иначе — страница прошлого запуска.
 * `forcedDays` — запустить сверку за столько дней.
 */
function reconciliation(forcedDays = null) {
  const runs = ['reconciliation_runs', '/api/operator/reconciliations?'];
  const [history] = holdPage({
    open: [runs],
    poll: [runs, OPERATOR_COUNTERS],
    ticks: randomInt(1, 3),
  });
  let runId = null;
  if (forcedDays !== null || chance(RECONCILIATION_START_SHARE)) {
    // По умолчанию — за сегодня; иногда за неделю или 30 дней (все демо-задания).
    const days = forcedDays ?? pick([1, 1, 1, 1, 1, 1, 1, 7, 7, 30]);
    const period = { from: moscowDayStart(-(days - 1)), to: moscowDayStart(1) };
    const run = postAction('reconciliation_start', '/api/operator/reconciliations', period, 201);
    runId = run === null ? null : run.id;
  } else if (history && history.items.length > 0 && chance(0.5)) {
    runId = pick(history.items).id;
  }
  if (runId === null) return;
  const run = ['reconciliation_run', `/api/operator/reconciliations/${runId}`];
  holdPage({ open: [run], poll: [run, OPERATOR_COUNTERS], ticks: randomInt(1, 2) });
}

function actionJournal(data) {
  if (!session.actorsLoaded) {
    // Авторы для фильтра: интерфейс загружает их один раз за сессию.
    fetchAll([['audit_actors', '/api/operator/audit/actors']]);
    session.actorsLoaded = true;
  }
  const first = ['audit', `/api/operator/audit?${queryString(auditQuery(data))}`];
  holdPage({ open: [first], poll: [first, OPERATOR_COUNTERS], ticks: randomInt(1, 3) });
  const other = ['audit', `/api/operator/audit?${queryString(auditQuery(data))}`];
  holdPage({ open: [other], poll: [other, OPERATOR_COUNTERS], ticks: randomInt(1, 2) });
}

function pickWeighted(weighted) {
  let roll = Math.random();
  for (const [value, weight] of weighted) {
    if (roll < weight) return value;
    roll -= weight;
  }
  return weighted[weighted.length - 1][0];
}

export function operator(data) {
  signIn(OPERATORS[(execution.vu.idInTest - 1) % OPERATORS.length]);
  session.visits += 1;

  // Очередь: группы и счётчики, опрос раз в 5 с.
  const [queue] = holdPage({
    open: [OPERATOR_QUEUE, OPERATOR_COUNTERS],
    poll: [OPERATOR_QUEUE, OPERATOR_COUNTERS],
    ticks: randomInt(2, 4),
  });
  const items = queue ? queue.groups.flatMap((group) => group.items) : [];

  // «Повторить сейчас» или «Запросить состояние» прямо в строке.
  const actionable = items.filter(
    (item) => item.task !== null && item.quickAction !== null && item.quickAction.available,
  );
  if (actionable.length > 0 && chance(QUICK_ACTION_SHARE)) quickAction(pick(actionable));

  // Карточка из очереди.
  const queued = items.filter((item) => item.task !== null);
  if (queued.length > 0 && chance(QUEUE_CARD_SHARE)) operatorCard(pick(queued).task.number);

  if (session.visits === FORCED_RECONCILIATION_VISIT) {
    const days = FORCED_RECONCILIATION_DAYS;
    reconciliation(days[execution.vu.idInTest % days.length]);
    return;
  }
  const next = pickWeighted(OPERATOR_PAGES);
  if (next === 'tasks') allTasks(data);
  if (next === 'unparsed') unparsedMessages();
  if (next === 'reconciliation') reconciliation();
  if (next === 'audit') actionJournal(data);
}

// ── Итог ───────────────────────────────────────────────────────────────────

function routeCount(metrics, route) {
  const metric = metrics[`http_req_duration{route:${route}}`];
  return metric ? metric.values.count : 0;
}

function summaryText(data) {
  const { metrics } = data;
  const read = metrics['http_req_duration{kind:read}'].values;
  const count = (name) => (metrics[name] ? metrics[name].values.count : 0);
  const lines = [
    `# Профиль 20 пользователей — ${new Date().toISOString()}`,
    '',
    `Стенд: ${BASE_URL}. Пользователи: ${INITIATOR_VUS} инициаторов, ${OPERATOR_VUS} операторов; разгон ${RAMP}, затем ${DURATION}.`,
    '',
    ...routeTable(metrics, ROUTES),
    '',
    `Чтение всего: ${read.count} запросов, p50 ${ms(read.med)} мс, p95 ${ms(read['p(95)'])} мс, p99 ${ms(read['p(99)'])} мс, max ${ms(read.max)} мс (ориентир p95 < ${READ_P95_MS} мс).`,
    `Запросов всего: ${metrics.http_reqs.values.count} (${metrics.http_reqs.values.rate.toFixed(2)} в секунду).`,
    `Действия: созданий ${routeCount(metrics, 'create_task')} (из них исправленных ${count('corrected_tasks')}), быстрых действий ${routeCount(metrics, 'query_state') + routeCount(metrics, 'retry_now')}, запусков сверки ${routeCount(metrics, 'reconciliation_start')}.`,
    `Ошибки: ${percent(metrics.http_req_failed.values.rate)} (ориентир < 1 %). Ожидаемые отказы (409, 422): ${count('expected_rejections')}.`,
    `Проверки: ${percent(metrics.checks.values.rate)} пройдено. Посещений страниц: ${count('iterations')}.`,
    thresholdsLine(metrics),
    '',
  ];
  return lines.join('\n');
}

export function handleSummary(data) {
  return writeSummary('demo-users', summaryText(data), data);
}
