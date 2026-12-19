import type { INestApplicationContext } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import { createLogger, type Service } from './logging/logging.js';
import { type Env, loadSettings, type Settings, SettingsError } from './settings/settings.js';

/**
 * Настройки процесса или выход с кодом 1. Неверные значения перечисляются в записи лога
 * уровня fatal: процесс не стартует с неверной настройкой.
 */
export function loadSettingsOrExit(env: Env, service: Service): Settings {
  try {
    return loadSettings(env);
  } catch (error) {
    if (!(error instanceof SettingsError)) throw error;
    createLogger('info', service).fatal({ problems: error.problems }, error.message);
    process.exit(1);
  }
}

/**
 * По SIGTERM и SIGINT закрывает приложение: NestJS вызывает хуки завершения модулей,
 * подключения к БД закрываются. Затем процесс выходит с кодом 0.
 */
export function closeOnSignals(app: INestApplicationContext): void {
  const logger = app.get(Logger);
  const close = (signal: NodeJS.Signals) => {
    logger.log({ signal }, 'Получен сигнал остановки');
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error({ err: error }, 'Процесс завершился с ошибкой');
        process.exit(1);
      },
    );
  };
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
}
