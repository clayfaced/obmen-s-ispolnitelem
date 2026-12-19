import type { AddressInfo } from 'node:net';
import { createEmulatorApp } from './emulator-app.js';
import { type Env, loadSettings } from './settings/settings.js';

export interface RunningEmulator {
  /** Базовый адрес эмулятора, например `http://127.0.0.1:53124`: это `EXECUTOR_URL` приложения. */
  url: string;
  /** Останавливает эмулятор: дожидается начатых шагов исполнения и отправки. */
  close(): Promise<void>;
}

/**
 * Запускает настоящий эмулятор в процессе проверки, на свободном порту, если `port` не задан.
 * Для стендов, которым эмулятор нужен как внешняя система, например уровня 3 в пакете API.
 *
 * `env` — те же переменные окружения, что у эмулятора в compose. Обязательны `DATABASE_URL`
 * (своя БД эмулятора), `EXECUTOR_TOKEN` и `APP_MESSAGES_URL`. По умолчанию лог — только ошибки,
 * цикл исполнения и отправки — 100 мс.
 */
export async function startEmulator(env: Env, port = 0): Promise<RunningEmulator> {
  const settings = loadSettings({ LOG_LEVEL: 'error', POLL_INTERVAL_MS: '100', ...env });
  const app = await createEmulatorApp(settings);
  await app.listen(port, '127.0.0.1');
  const address = app.getHttpServer().address() as AddressInfo;
  return { url: `http://127.0.0.1:${address.port}`, close: () => app.close() };
}
