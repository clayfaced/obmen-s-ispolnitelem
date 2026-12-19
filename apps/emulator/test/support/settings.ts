import { loadSettings, type Env, type Settings } from '../../src/settings/settings.js';

export const TEST_TOKEN = 'test-executor-token';

/**
 * Настройки эмулятора для проверок: в логе только ошибки, частый цикл, исполнение через минуту.
 * Сообщения по умолчанию уходят на закрытый порт: проверка сообщений задаёт свой приёмник.
 */
export function testSettings(env: Env): Settings {
  return loadSettings({
    LOG_LEVEL: 'error',
    EXECUTOR_TOKEN: TEST_TOKEN,
    APP_MESSAGES_URL: 'http://127.0.0.1:9/api/executor/messages',
    EXECUTION_DELAY_SECONDS: '60',
    POLL_INTERVAL_MS: '100',
    ...env,
  });
}
