/**
 * Стенд сквозных проверок — `docker compose up` в демо-профиле.
 *
 * Адреса и пороги читаются из тех же переменных окружения, что задают стенд compose:
 * стенд на других портах проверяется без правки кода.
 */
const env = process.env;

/** Приложение: `APP_URL` или `http://localhost:${APP_PORT}`, по умолчанию порт 8080. */
export const APP_URL = env.APP_URL ?? `http://localhost:${env.APP_PORT ?? 8080}`;

/** Эмулятор исполнителя (API пульта): `EMULATOR_URL` или `http://localhost:${EMULATOR_PORT}`. */
export const EMULATOR_URL = env.EMULATOR_URL ?? `http://localhost:${env.EMULATOR_PORT ?? 8081}`;

/**
 * Значения демо-профиля, от которых зависит, когда задание дойдёт до итога
 * (`apps/api/src/settings/settings.ts`, ADR-0016 и ADR-0020).
 */
export const demoProfile = {
  /** Первый запрос состояния после квитанции. */
  firstStatusQueryAfterSeconds: positiveInt('FIRST_STATUS_QUERY_AFTER_SECONDS', 30),
  /** Цикл фонового процесса: за это время он берёт новое задание. */
  workerPollIntervalMs: positiveInt('WORKER_POLL_INTERVAL_MS', 1_000),
} as const;

/** Карточка задания в интерфейсе обновляется раз в 5 с. */
export const CARD_REFRESH_MS = 5_000;

/** Запас на сборку страниц, сеть и медленный Docker. */
const RESERVE_MS = 15_000;

/**
 * Сколько ждать «Выполнено» на карточке после создания задания.
 *
 * Результат узнаёт либо сообщение исполнителя (через задержку исполнения после квитанции),
 * либо первый запрос состояния. В демо-профиле задержка исполнения короче первого запроса,
 * поэтому верхняя граница — захват задания, первый запрос состояния, ещё один цикл фонового
 * процесса и обновление карточки.
 */
export function doneWithinMs(executionDelaySeconds: number): number {
  const { firstStatusQueryAfterSeconds, workerPollIntervalMs } = demoProfile;
  if (executionDelaySeconds > firstStatusQueryAfterSeconds) {
    throw new Error(
      `Стенд не в демо-профиле: задержка исполнения ${executionDelaySeconds} с больше первого ` +
        `запроса состояния ${firstStatusQueryAfterSeconds} с (FIRST_STATUS_QUERY_AFTER_SECONDS)`,
    );
  }
  return (
    workerPollIntervalMs +
    firstStatusQueryAfterSeconds * 1_000 +
    workerPollIntervalMs +
    CARD_REFRESH_MS +
    RESERVE_MS
  );
}

function positiveInt(variable: string, fallback: number): number {
  const raw = env[variable];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${variable}: ожидается целое число больше нуля, получено «${raw}»`);
  }
  return value;
}
