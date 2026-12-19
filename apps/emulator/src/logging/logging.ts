import type { DynamicModule } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { pino, type LoggerOptions } from 'pino';
import type { LogLevel } from '../settings/settings.js';

/** JSON-логи pino в stdout. */
export function pinoOptions(level: LogLevel): LoggerOptions {
  return {
    level,
    base: { service: 'emulator' },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    redact: { paths: ['req.headers.authorization'], censor: '[скрыто]' },
  };
}

/** Логгер вне NestJS: для ошибок до старта приложения. */
export function createLogger(level: LogLevel) {
  return pino(pinoOptions(level));
}

export function loggerModule(level: LogLevel): DynamicModule {
  return LoggerModule.forRoot({
    pinoHttp: {
      ...pinoOptions(level),
      // Пульт опрашивает API пульта, а compose — проверки живости: в логе они не нужны.
      autoLogging: { ignore: (req) => req.url?.startsWith('/health/') ?? false },
    },
  });
}
