import type { DynamicModule } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { pino, type LoggerOptions } from 'pino';
import type { LogLevel } from '../settings/settings.js';

/** Какой процесс пишет запись: API, фоновый процесс или разовый `migrate`. */
export type Service = 'api' | 'worker' | 'migrate';

/** JSON-логи pino в stdout, одинаковые для всех процессов пакета. */
export function pinoOptions(level: LogLevel, service: Service): LoggerOptions {
  return {
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: {
      paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
      censor: '[скрыто]',
    },
  };
}

/** Логгер вне NestJS: для `migrate` и для ошибок до старта приложения. */
export function createLogger(level: LogLevel, service: Service) {
  return pino(pinoOptions(level, service));
}

export function loggerModule(level: LogLevel, service: Service): DynamicModule {
  return LoggerModule.forRoot({
    pinoHttp: {
      ...pinoOptions(level, service),
      // Проверки живости compose опрашивает каждые несколько секунд, в логе они не нужны.
      autoLogging: { ignore: (req) => req.url?.startsWith('/health/') ?? false },
    },
  });
}
