import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { ApiModule } from './api.module.js';
import type { Settings } from './settings/settings.js';
import { serveWeb } from './web/serve-web.js';

/**
 * Собирает приложение API без запуска сервера: его используют точка входа и проверки.
 * Маршруты API живут под `/api`, проверки живости — под `/health`.
 */
export async function createApiApp(settings: Settings): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(ApiModule.forRoot(settings), {
    bufferLogs: true,
  });
  configureApiApp(app, settings);
  return app;
}

/** Настройка приложения поверх модулей: лог, префикс `/api`, раздача интерфейса. */
export function configureApiApp(app: NestExpressApplication, settings: Settings): void {
  app.useLogger(app.get(Logger));
  app.disable('x-powered-by');
  app.setGlobalPrefix('api', { exclude: ['health/live', 'health/ready'] });
  serveWeb(app, settings.webDistDir);
}
