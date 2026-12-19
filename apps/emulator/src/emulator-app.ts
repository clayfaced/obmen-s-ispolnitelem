import { fileURLToPath } from 'node:url';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { EmulatorModule } from './emulator.module.js';
import type { Settings } from './settings/settings.js';

/** Пульт эмулятора — HTML-страница без сборки, её отдаёт сам эмулятор (ADR-0019). */
const CONSOLE_DIR = fileURLToPath(new URL('../public', import.meta.url));

/** Собирает эмулятор без запуска сервера: его используют точка входа и проверки. */
export async function createEmulatorApp(settings: Settings): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(EmulatorModule.forRoot(settings), {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  app.disable('x-powered-by');
  // Импорт демо-данных передаёт до 1000 операций за запрос: умолчание body-parser — 100 КБ.
  app.useBodyParser('json', { limit: '10mb' });
  app.useStaticAssets(CONSOLE_DIR);
  return app;
}
