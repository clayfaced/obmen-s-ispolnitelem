import { fileURLToPath } from 'node:url';

export const PROFILES = ['demo', 'production'] as const;
/** «Демо» включён в Docker Compose по умолчанию, «рабочий» описан в README. */
export type Profile = (typeof PROFILES)[number];

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Пороги и периодичность модели состояний (ADR-0016), в секундах. */
export interface Thresholds {
  /** Пауза автоповторов: с неё начинается удвоение. */
  retryPauseMinSeconds: number;
  /** Потолок паузы автоповторов. */
  retryPauseMaxSeconds: number;
  /** Через сколько задание, которое ждёт попытки, попадает в «Долго не доставляется». */
  slowDeliveryAfterSeconds: number;
  /** Первый запрос состояния после квитанции или закрытия. */
  firstStatusQueryAfterSeconds: number;
  /** Через сколько задание с квитанцией без результата попадает в «Нет результата». */
  noResultAfterSeconds: number;
  /** Потолок интервала запросов состояния. */
  statusQueryIntervalMaxSeconds: number;
  /** Срок действия попытки по часам приложения (ADR-0018). */
  attemptTtlSeconds: number;
  /** Запас к сроку попытки на расхождение часов. */
  attemptTtlMarginSeconds: number;
}

/** Цикл фонового процесса (ADR-0020). */
export interface WorkerSettings {
  pollIntervalMs: number;
  /** Сколько заданий процесс берёт за один цикл. */
  batchSize: number;
  /** Сколько обменов процесс ведёт одновременно. */
  concurrency: number;
  /** Аренда задания на время обмена. */
  leaseSeconds: number;
  /**
   * Файл проверки живости: процесс обновляет его после каждого удачного цикла, compose смотрит
   * на время изменения. null — не вести.
   */
  heartbeatFile: string | null;
}

export interface Settings {
  profile: Profile;
  port: number;
  databaseUrl: string;
  logLevel: LogLevel;
  /** Каталог собранного интерфейса, который раздаёт API. */
  webDistDir: string;
  executor: {
    url: string;
    /** Общий статический токен в заголовке `Authorization: Bearer …` (ADR-0018). */
    token: string;
    timeoutMs: number;
  };
  thresholds: Thresholds;
  worker: WorkerSettings;
  session: {
    /** Сессия скользящая: истекает, если столько секунд не было обращений. */
    idleTimeoutSeconds: number;
  };
}

/** Значения профилей — ADR-0016 и спецификация, раздел «Настройки и профили». */
const PROFILE_THRESHOLDS: Record<Profile, Thresholds> = {
  demo: {
    retryPauseMinSeconds: 2,
    retryPauseMaxSeconds: 30,
    slowDeliveryAfterSeconds: 60,
    firstStatusQueryAfterSeconds: 30,
    noResultAfterSeconds: 2 * 60,
    statusQueryIntervalMaxSeconds: 5 * 60,
    attemptTtlSeconds: 3 * 60,
    attemptTtlMarginSeconds: 60,
  },
  production: {
    retryPauseMinSeconds: 60,
    retryPauseMaxSeconds: 16 * 60,
    slowDeliveryAfterSeconds: 15 * 60,
    firstStatusQueryAfterSeconds: 10 * 60,
    noResultAfterSeconds: 30 * 60,
    statusQueryIntervalMaxSeconds: 60 * 60,
    attemptTtlSeconds: 24 * 60 * 60,
    attemptTtlMarginSeconds: 60 * 60,
  },
};

const THRESHOLD_VARIABLES: Record<keyof Thresholds, string> = {
  retryPauseMinSeconds: 'RETRY_PAUSE_MIN_SECONDS',
  retryPauseMaxSeconds: 'RETRY_PAUSE_MAX_SECONDS',
  slowDeliveryAfterSeconds: 'SLOW_DELIVERY_AFTER_SECONDS',
  firstStatusQueryAfterSeconds: 'FIRST_STATUS_QUERY_AFTER_SECONDS',
  noResultAfterSeconds: 'NO_RESULT_AFTER_SECONDS',
  statusQueryIntervalMaxSeconds: 'STATUS_QUERY_INTERVAL_MAX_SECONDS',
  attemptTtlSeconds: 'ATTEMPT_TTL_SECONDS',
  attemptTtlMarginSeconds: 'ATTEMPT_TTL_MARGIN_SECONDS',
};

const DEFAULT_WEB_DIST_DIR = fileURLToPath(new URL('../../../web/dist', import.meta.url));

export type Env = Readonly<Record<string, string | undefined>>;

/**
 * Собирает настройки API, фонового процесса и `migrate` из переменных окружения.
 * Пороги берутся из профиля, каждое значение можно переопределить своей переменной.
 * Если хоть одно значение неверно, бросает {@link SettingsError} со списком всех неверных.
 */
export function loadSettings(env: Env): Settings {
  const read = new EnvReader(env);

  const profile = read.oneOf('APP_PROFILE', PROFILES, 'production');
  const profileThresholds = PROFILE_THRESHOLDS[profile];
  const thresholds = Object.fromEntries(
    Object.entries(THRESHOLD_VARIABLES).map(([key, variable]) => [
      key,
      read.positiveInt(variable, profileThresholds[key as keyof Thresholds]),
    ]),
  ) as unknown as Thresholds;
  if (thresholds.retryPauseMinSeconds > thresholds.retryPauseMaxSeconds) {
    read.reject('RETRY_PAUSE_MIN_SECONDS', 'не может быть больше RETRY_PAUSE_MAX_SECONDS');
  }

  const settings: Settings = {
    profile,
    port: read.port('PORT', 8080),
    databaseUrl: read.secretUrl('DATABASE_URL', ['postgres:', 'postgresql:']),
    logLevel: read.oneOf('LOG_LEVEL', LOG_LEVELS, 'info'),
    webDistDir: read.text('WEB_DIST_DIR', DEFAULT_WEB_DIST_DIR),
    executor: {
      url: read.url('EXECUTOR_URL', ['http:', 'https:'], 'http://localhost:8081'),
      token: read.secret('EXECUTOR_TOKEN'),
      timeoutMs: read.positiveInt('EXECUTOR_TIMEOUT_MS', 10_000),
    },
    thresholds,
    worker: {
      pollIntervalMs: read.positiveInt('WORKER_POLL_INTERVAL_MS', 1_000),
      batchSize: read.positiveInt('WORKER_BATCH_SIZE', 10),
      concurrency: read.positiveInt('WORKER_CONCURRENCY', 10),
      leaseSeconds: read.positiveInt('LEASE_SECONDS', 30),
      heartbeatFile: read.text('WORKER_HEARTBEAT_FILE', '') || null,
    },
    session: {
      idleTimeoutSeconds: read.positiveInt('SESSION_IDLE_TIMEOUT_SECONDS', 8 * 60 * 60),
    },
  };
  read.throwIfRejected();
  return settings;
}

export interface SettingsProblem {
  variable: string;
  problem: string;
}

export class SettingsError extends Error {
  constructor(readonly problems: readonly SettingsProblem[]) {
    super(
      ['Неверные настройки:', ...problems.map((p) => `- ${p.variable}: ${p.problem}`)].join('\n'),
    );
    this.name = 'SettingsError';
  }
}

/** Читает переменные и копит ошибки, чтобы сообщить обо всех неверных значениях сразу. */
class EnvReader {
  private readonly problems: SettingsProblem[] = [];

  constructor(private readonly env: Env) {}

  reject(variable: string, problem: string): void {
    this.problems.push({ variable, problem });
  }

  throwIfRejected(): void {
    if (this.problems.length > 0) {
      throw new SettingsError(this.problems);
    }
  }

  text(variable: string, fallback: string): string {
    return this.raw(variable) ?? fallback;
  }

  oneOf<const T extends string>(variable: string, allowed: readonly T[], fallback: T): T {
    const value = this.raw(variable);
    if (value === undefined) return fallback;
    if ((allowed as readonly string[]).includes(value)) return value as T;
    this.reject(variable, `ожидалось одно из: ${allowed.join(', ')}; получено «${value}»`);
    return fallback;
  }

  positiveInt(variable: string, fallback: number): number {
    const value = this.raw(variable);
    if (value === undefined) return fallback;
    if (/^\d+$/.test(value) && Number(value) > 0 && Number.isSafeInteger(Number(value))) {
      return Number(value);
    }
    this.reject(variable, `ожидалось целое число больше нуля; получено «${value}»`);
    return fallback;
  }

  port(variable: string, fallback: number): number {
    const value = this.raw(variable);
    if (value === undefined) return fallback;
    if (/^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 65_535) {
      return Number(value);
    }
    this.reject(variable, `ожидался номер порта от 1 до 65535; получено «${value}»`);
    return fallback;
  }

  url(variable: string, protocols: readonly string[], fallback: string): string {
    const value = this.raw(variable);
    if (value === undefined) return fallback;
    if (isUrlWithProtocol(value, protocols)) return value;
    this.reject(variable, `ожидался адрес ${protocols.join(' или ')}//…; получено «${value}»`);
    return fallback;
  }

  /** Обязательный адрес, который может содержать пароль: в сообщение об ошибке не попадает. */
  secretUrl(variable: string, protocols: readonly string[]): string {
    const value = this.raw(variable);
    if (value === undefined) {
      this.reject(variable, 'значение обязательно');
      return '';
    }
    if (!isUrlWithProtocol(value, protocols)) {
      this.reject(variable, `ожидался адрес ${protocols.join(' или ')}//…`);
    }
    return value;
  }

  /** Обязательный секрет: в сообщение об ошибке не попадает. */
  secret(variable: string): string {
    const value = this.raw(variable);
    if (value === undefined) {
      this.reject(variable, 'значение обязательно');
      return '';
    }
    return value;
  }

  /** Пустая строка считается незаданным значением: так ведёт себя `${VAR:-}` в compose. */
  private raw(variable: string): string | undefined {
    const value = this.env[variable]?.trim();
    return value === undefined || value === '' ? undefined : value;
  }
}

function isUrlWithProtocol(value: string, protocols: readonly string[]): boolean {
  return URL.canParse(value) && protocols.includes(new URL(value).protocol);
}
