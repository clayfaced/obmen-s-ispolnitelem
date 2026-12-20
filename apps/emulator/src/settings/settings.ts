export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Настройки эмулятора. Общего кода с приложением у эмулятора нет (ADR-0018, ADR-0019). */
export interface Settings {
  port: number;
  databaseUrl: string;
  logLevel: LogLevel;
  /** Общий статический токен контракта: эмулятор проверяет его и сам отправляет приложению. */
  executorToken: string;
  /** Адрес приложения, на который эмулятор отправляет свои сообщения. */
  appMessagesUrl: string;
  /** Правила исполнителя. При старте записываются в таблицу настроек его БД. */
  rules: {
    /** Через сколько секунд после регистрации операция исполняется. */
    executionDelaySeconds: number;
    /** Сумма выше лимита получает отказ. */
    amountLimitKopecks: number;
    /** Коды получателей, которым исполнитель отказывает. */
    blockedRecipientCodes: string[];
  };
  messages: {
    /** Пауза после первой неудачной отправки; дальше она удваивается до потолка. */
    retryPauseMinSeconds: number;
    retryPauseMaxSeconds: number;
    /** Сколько ждать ответа приложения на одно сообщение. */
    timeoutMs: number;
  };
  /** Как часто эмулятор исполняет операции, срок которых наступил, и отправляет сообщения. */
  pollIntervalMs: number;
  /** Разрешён ли сброс состояния через API пульта. Нужен проверкам, в демо выключен. */
  consoleResetEnabled: boolean;
}

export type Env = Readonly<Record<string, string | undefined>>;

/** Собирает настройки из переменных окружения или бросает {@link SettingsError} со списком неверных. */
export function loadSettings(env: Env): Settings {
  const problems: SettingsProblem[] = [];
  const raw = (variable: string) => {
    const value = env[variable]?.trim();
    return value === undefined || value === '' ? undefined : value;
  };
  const integer = (variable: string, fallback: number, min: number, max: number): number => {
    const value = raw(variable);
    if (value === undefined) return fallback;
    if (/^\d+$/.test(value) && Number(value) >= min && Number(value) <= max) return Number(value);
    problems.push({
      variable,
      problem: `ожидалось целое число от ${min} до ${max}; получено «${value}»`,
    });
    return fallback;
  };
  const flag = (variable: string, fallback: boolean): boolean => {
    const value = raw(variable);
    if (value === undefined) return fallback;
    if (value === 'true' || value === 'false') return value === 'true';
    problems.push({ variable, problem: `ожидалось true или false; получено «${value}»` });
    return fallback;
  };
  const required = (variable: string): string => {
    const value = raw(variable);
    if (value === undefined) problems.push({ variable, problem: 'значение обязательно' });
    return value ?? '';
  };

  const port = integer('PORT', 8081, 1, 65_535);

  // Адрес может содержать пароль, поэтому в сообщение об ошибке не попадает.
  const databaseUrl = required('DATABASE_URL');
  if (
    databaseUrl !== '' &&
    (!URL.canParse(databaseUrl) ||
      !['postgres:', 'postgresql:'].includes(new URL(databaseUrl).protocol))
  ) {
    problems.push({ variable: 'DATABASE_URL', problem: 'ожидался адрес postgres://…' });
  }

  let logLevel: LogLevel = 'info';
  const logLevelValue = raw('LOG_LEVEL');
  if (logLevelValue !== undefined) {
    if ((LOG_LEVELS as readonly string[]).includes(logLevelValue)) {
      logLevel = logLevelValue as LogLevel;
    } else {
      problems.push({
        variable: 'LOG_LEVEL',
        problem: `ожидалось одно из: ${LOG_LEVELS.join(', ')}; получено «${logLevelValue}»`,
      });
    }
  }

  const executorToken = required('EXECUTOR_TOKEN');

  const appMessagesUrl = required('APP_MESSAGES_URL');
  if (
    appMessagesUrl !== '' &&
    (!URL.canParse(appMessagesUrl) ||
      !['http:', 'https:'].includes(new URL(appMessagesUrl).protocol))
  ) {
    problems.push({
      variable: 'APP_MESSAGES_URL',
      problem: `ожидался адрес http://…; получено «${appMessagesUrl}»`,
    });
  }

  const rules = {
    executionDelaySeconds: integer('EXECUTION_DELAY_SECONDS', 10, 0, 86_400 * 365),
    // По умолчанию лимит — 1 000 000,00 ₽.
    amountLimitKopecks: integer('AMOUNT_LIMIT_KOPECKS', 100_000_000, 1, Number.MAX_SAFE_INTEGER),
    blockedRecipientCodes: (raw('BLOCKED_RECIPIENTS') ?? '')
      .split(',')
      .map((code) => code.trim())
      .filter((code) => code !== ''),
  };

  const messages = {
    retryPauseMinSeconds: integer('MESSAGE_RETRY_PAUSE_MIN_SECONDS', 1, 1, 86_400),
    retryPauseMaxSeconds: integer('MESSAGE_RETRY_PAUSE_MAX_SECONDS', 60, 1, 86_400),
    timeoutMs: integer('MESSAGE_TIMEOUT_MS', 5_000, 1, 600_000),
  };
  if (messages.retryPauseMaxSeconds < messages.retryPauseMinSeconds) {
    problems.push({
      variable: 'MESSAGE_RETRY_PAUSE_MAX_SECONDS',
      problem: 'потолок паузы меньше начальной паузы MESSAGE_RETRY_PAUSE_MIN_SECONDS',
    });
  }

  const pollIntervalMs = integer('POLL_INTERVAL_MS', 1_000, 10, 60_000);
  const consoleResetEnabled = flag('CONSOLE_RESET_ENABLED', false);

  if (problems.length > 0) throw new SettingsError(problems);
  return {
    port,
    databaseUrl,
    logLevel,
    executorToken,
    appMessagesUrl,
    rules,
    messages,
    pollIntervalMs,
    consoleResetEnabled,
  };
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
