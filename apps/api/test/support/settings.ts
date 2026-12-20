import { loadSettings, type Env, type Settings } from '../../src/settings/settings.js';

/** Настройки для проверок: демо-профиль, тихий лог; пороги переопределяются в секундах. */
export function testSettings(env: Env): Settings {
  return loadSettings({
    APP_PROFILE: 'demo',
    LOG_LEVEL: 'warn',
    EXECUTOR_TOKEN: 'test-executor-token',
    ...env,
  });
}
