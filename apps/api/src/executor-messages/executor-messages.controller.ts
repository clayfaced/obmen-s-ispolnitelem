import type { IncomingMessage } from 'node:http';
import { Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Request } from 'express';
import { Public } from '../auth/access.js';
import { AcceptsAnyMediaType } from '../http/json-only.guard.js';
import { ExecutorMessagesService } from './executor-messages.service.js';
import { ExecutorTokenGuard } from './executor-token.guard.js';

/** Адрес сообщений исполнителя: `APP_MESSAGES_URL` эмулятора. */
const MESSAGES_PATH = '/api/executor/messages';

/**
 * Сообщения исполнителя: без сессии, по статическому токену (ADR-0018). Ответ `204` уходит
 * только после фиксации; неразобранное сообщение и сообщение с незнакомым ключом тоже получают
 * `204`: на ошибку исполнитель повторял бы такое сообщение бесконечно.
 */
@Controller('executor/messages')
@Public()
@AcceptsAnyMediaType()
@UseGuards(ExecutorTokenGuard)
export class ExecutorMessagesController {
  constructor(private readonly messages: ExecutorMessagesService) {}

  @Post()
  @HttpCode(204)
  async receive(@Req() request: Request): Promise<void> {
    const body: unknown = request.body;
    await this.messages.receive(
      typeof body === 'string' ? body : body === undefined ? '' : JSON.stringify(body),
    );
  }
}

/**
 * Тело сообщения исполнителя читается строкой, какой бы ни был `Content-Type`: разбор JSON
 * делает сам маршрут, иначе неразобранное тело получило бы `400` до него и не сохранилось бы.
 * Вызывать до `app.init()`: разбор JSON NestJS подключает при инициализации, после этого.
 */
export function readExecutorMessagesAsText(app: NestExpressApplication): void {
  app.useBodyParser('text', {
    type: (request: IncomingMessage) => pathOf(request.url) === MESSAGES_PATH,
  });
}

/** Путь без строки запроса и косой черты в конце, в нижнем регистре — как его сопоставляет Express. */
function pathOf(url: string | undefined): string {
  return (url ?? '').split('?')[0]!.replace(/\/+$/, '').toLowerCase();
}
