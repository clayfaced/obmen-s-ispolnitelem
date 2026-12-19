export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Настройки эмулятора. Общего кода с приложением у эмулятора нет (ADR-0018, ADR-0019). */
export interface Settings {
  port: number;
  databaseUrl: string;
  logLevel: LogLevel;
}

export type Env = Readonly<Record<string, string | undefined>>;

/** Собирает настройки из переменных окружения или бросает {@link SettingsError} со списком неверных. */
export function loadSettings(env: Env): Settings {
  const problems: SettingsProblem[] = [];
  const raw = (variable: string) => {
    const value = env[variable]?.trim();
    return value === undefined || value === '' ? undefined : value;
  };

  let port = 8081;
  const portValue = raw('PORT');
  if (portValue !== undefined) {
    if (/^\d+$/.test(portValue) && Number(portValue) >= 1 && Number(portValue) <= 65_535) {
      port = Number(portValue);
    } else {
      problems.push({
        variable: 'PORT',
        problem: `ожидался номер порта от 1 до 65535; получено «${portValue}»`,
      });
    }
  }

  // Адрес может содержать пароль, поэтому в сообщение об ошибке не попадает.
  const databaseUrl = raw('DATABASE_URL') ?? '';
  if (databaseUrl === '') {
    problems.push({ variable: 'DATABASE_URL', problem: 'значение обязательно' });
  } else if (
    !URL.canParse(databaseUrl) ||
    !['postgres:', 'postgresql:'].includes(new URL(databaseUrl).protocol)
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

  if (problems.length > 0) throw new SettingsError(problems);
  return { port, databaseUrl, logLevel };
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
