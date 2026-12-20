import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import type { Settings } from './settings/settings.js';
import { WorkerModule } from './worker/worker.module.js';

/** Собирает фоновый процесс без запуска: его используют точка входа и проверки. */
export async function createWorkerApp(settings: Settings): Promise<INestApplicationContext> {
  const app = await NestFactory.createApplicationContext(WorkerModule.forRoot(settings), {
    bufferLogs: true,
  });
  app.useLogger(app.get(Logger));
  return app;
}
