/**
 * Общее для сценариев k6: адрес стенда, вход, случайные значения, периоды по московскому
 * времени, пороги по маршрутам и таблица итога.
 */
import http from 'k6/http';

export const BASE_URL = __ENV.APP_URL || `http://localhost:${__ENV.APP_PORT || '8080'}`;
export const EMULATOR_URL =
  __ENV.EMULATOR_URL || `http://localhost:${__ENV.EMULATOR_PORT || '8081'}`;
export const PASSWORD = __ENV.DEMO_PASSWORD || 'demo';
export const RESULTS_DIR = __ENV.RESULTS_DIR || 'load/results';

export const INITIATORS = ['sokolova', 'lebedev', 'kovaleva'];
export const OPERATORS = ['mironov', 'belova'];

/** Период опроса открытой страницы, как `refetchInterval` интерфейса. */
export const POLL_SECONDS = 5;

/** Ориентир p95 для чтения, если у маршрута не задан свой. */
export const READ_P95_MS = 300;

// ── Случайные значения ────────────────────────────────────────────────────

export const randomInt = (min, max) => min + Math.floor(Math.random() * (max - min + 1));
export const pick = (items) => items[Math.floor(Math.random() * items.length)];
export const chance = (share) => Math.random() < share;

export function pickSome(items, max) {
  const shuffled = [...items].sort(() => Math.random() - 0.5);
  return shuffled.slice(0, randomInt(1, max));
}

/** UUID v4 для ключа отправки формы (ADR-0003). */
export function uuid() {
  const hex = [...Array(32)].map(() => Math.floor(Math.random() * 16).toString(16));
  hex[12] = '4';
  hex[16] = ((parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const s = hex.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}

/** Строка запроса как у `URLSearchParams` интерфейса: массив — повтор параметра. */
export function queryString(params) {
  const parts = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    for (const item of Array.isArray(value) ? value : [value]) {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(item))}`);
    }
  }
  return parts.join('&');
}

// ── Периоды: интерфейс считает календарные дни в поясе браузера (у демо-пользователей — Москва)

const MOSCOW_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Начало московского дня: 0 — сегодня, -1 — вчера, 1 — завтра. Момент ISO в UTC. */
export function moscowDayStart(daysFromToday = 0) {
  const moscow = new Date(Date.now() + MOSCOW_OFFSET_MS);
  moscow.setUTCHours(0, 0, 0, 0);
  return new Date(moscow.getTime() - MOSCOW_OFFSET_MS + daysFromToday * DAY_MS).toISOString();
}

/** Последние `days` дней включая сегодня: от начала первого до начала завтрашнего. */
export function lastDays(days) {
  return { from: moscowDayStart(-(days - 1)), to: moscowDayStart(1) };
}

/** Текущий месяц по сегодняшний день — период «Отчёта о выполнении» по умолчанию. */
export function monthToDate() {
  const moscow = new Date(Date.now() + MOSCOW_OFFSET_MS);
  const daysIntoMonth = moscow.getUTCDate() - 1;
  return { from: moscowDayStart(-daysIntoMonth), to: moscowDayStart(1) };
}

// ── Запросы ────────────────────────────────────────────────────────────────

/** Параметры запроса с тегами маршрута: по ним считаются итоги и пороги. */
export function routeParams(routes, route, extra = {}) {
  const { name, kind } = routes[route];
  return { ...extra, tags: { name, route, kind, ...(extra.tags || {}) } };
}

/** Запрос входа; `requestParams` с тегами — в итоги прогона или в подготовку. */
export function postLogin(login, requestParams = {}) {
  return http.post(`${BASE_URL}/api/auth/login`, JSON.stringify({ login, password: PASSWORD }), {
    ...requestParams,
    headers: { 'Content-Type': 'application/json' },
  });
}

/** Сессия для подготовки и проверки: вход и чтение JSON с тегом `kind`, не входят в итоги маршрутов. */
export function serviceSession(kind) {
  const jar = http.cookieJar();
  const params = { tags: { kind } };
  return {
    login(name) {
      jar.clear(BASE_URL);
      const res = postLogin(name, params);
      if (res.status !== 200)
        throw new Error(`Стенд ${BASE_URL} не пускает ${name}: ${res.status}`);
    },
    get(url) {
      const res = http.get(url.startsWith('http') ? url : `${BASE_URL}${url}`, params);
      if (res.status !== 200) throw new Error(`${url}: ${res.status} ${res.body}`);
      return res.json();
    },
    logout() {
      jar.clear(BASE_URL);
    },
  };
}

// ── Пороги и итог ──────────────────────────────────────────────────────────

/**
 * Пороги по маршрутам: p95 (свой у маршрута или ориентир чтения) и доля ошибок. Порог на каждый
 * маршрут нужен ещё и затем, чтобы k6 вывел его подметрики в итог.
 */
export function routeThresholds(routes) {
  const thresholds = {};
  for (const [route, { kind, p95 }] of Object.entries(routes)) {
    thresholds[`http_req_duration{route:${route}}`] = [`p(95)<${p95 ?? READ_P95_MS}`];
    thresholds[`http_req_failed{route:${route}}`] = ['rate<0.01'];
    if (kind === undefined) throw new Error(`У маршрута ${route} нет вида`);
  }
  return thresholds;
}

export const ms = (value) => (value === undefined ? '—' : value.toFixed(1));
export const percent = (rate) => (rate === undefined ? '—' : `${(rate * 100).toFixed(2)} %`);

/** Строки таблицы итога: маршруты, по которым были запросы. */
export function routeTable(metrics, routes) {
  const lines = [
    '| Маршрут | Вид | Запросов | p50, мс | p95, мс | p99, мс | max, мс | Порог p95, мс | Ошибок |',
    '|---|---|--:|--:|--:|--:|--:|--:|--:|',
  ];
  for (const [route, { name, kind, p95 }] of Object.entries(routes)) {
    const duration = metrics[`http_req_duration{route:${route}}`];
    const failed = metrics[`http_req_failed{route:${route}}`];
    const values = duration ? duration.values : {};
    if (!values.count) continue;
    lines.push(
      `| ${name} | ${kind} | ${values.count} | ${ms(values.med)} | ${ms(values['p(95)'])} | ${ms(values['p(99)'])} | ${ms(values.max)} | ${p95 ?? READ_P95_MS} | ${percent(failed ? failed.values.rate : undefined)} |`,
    );
  }
  return lines;
}

/** Невыполненные пороги: `метрика: условие`. */
export function failedThresholds(metrics) {
  const failed = [];
  for (const [name, metric] of Object.entries(metrics)) {
    for (const [condition, result] of Object.entries(metric.thresholds || {})) {
      if (!result.ok) failed.push(`${name}: ${condition}`);
    }
  }
  return failed;
}

export function thresholdsLine(metrics) {
  const failed = failedThresholds(metrics);
  return failed.length === 0
    ? 'Пороги: все выполнены.'
    : `Пороги не выполнены (${failed.length}): ${failed.join('; ')}.`;
}

/** Итог в stdout и в `RESULTS_DIR`: таблица — `<имя>.md`, все метрики k6 — `<имя>.json`. */
export function writeSummary(name, text, data) {
  return {
    stdout: `\n${text}\n`,
    [`${RESULTS_DIR}/${name}.md`]: text,
    [`${RESULTS_DIR}/${name}.json`]: JSON.stringify(data, null, 2),
  };
}
