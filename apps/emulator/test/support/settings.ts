import { loadSettings, type Env, type Settings } from '../../src/settings/settings.js';

/** Настройки эмулятора для проверок: тихий лог. */
export function testSettings(env: Env): Settings {
  return loadSettings({ LOG_LEVEL: 'warn', ...env });
}
