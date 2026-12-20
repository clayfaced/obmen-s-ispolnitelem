import type { IncomingMessage } from 'node:http';
import { Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { Public } from '../auth/access.js';
import { AcceptsAnyMediaType } from '../http/json-only.guard.js';
import { ExecutorMessagesService } from './executor-messages.service.js';
import { ExecutorTokenGuard } from './executor-token.guard.js';
import { MAX_MESSAGE_BYTES, type MessageBody } from './incoming-message.js';

/** Адрес сообщений исполнителя: `APP_MESSAGES_URL` эмулятора. */
const MESSAGES_PATH = '/api/executor/messages';

/**
 * Сообщения исполнителя: без сессии, по статическому токену (ADR-0018). Ответ `204` уходит
 * только после фиксации; неразобранное сообщение, сообщение с незнакомым ключом и слишком
 * большое тело тоже получают `204`: на ошибку исполнитель повторял бы такое сообщение бесконечно.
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
    await this.messages.receive(request.body as MessageBody);
  }
}

/**
 * Тело сообщения исполнителя читается само, какой бы ни был `Content-Type` и размер: разбор
 * JSON делает маршрут, иначе неразобранное тело получило бы `400`, а большое — `413` до него
 * и не сохранилось бы. Хранится не больше {@link MAX_MESSAGE_BYTES}, остаток дочитывается
 * и отбрасывается. Вызывать до `app.init()`: разбор JSON NestJS подключает при инициализации,
 * а он пропускает запрос, тело которого уже прочитано.
 */
export function readExecutorMessagesAsText(app: NestExpressApplication): void {
  app.use((request: Request, _response: Response, next: NextFunction) => {
    if (request.method !== 'POST' || pathOf(request.url) !== MESSAGES_PATH) {
      next();
      return;
    }
    readLimited(request, MAX_MESSAGE_BYTES).then((body) => {
      request.body = body;
      // Признак body-parser «тело уже прочитано»: разбор JSON NestJS его не тронет.
      (request as Request & { _body?: boolean })._body = true;
      next();
    }, next);
  });
}

/** Первые `limit` байт тела как текст UTF-8 и сколько байт пришло всего. */
function readLimited(stream: IncomingMessage, limit: number): Promise<MessageBody> {
  return new Promise((resolve, reject) => {
    const kept: Buffer[] = [];
    let keptBytes = 0;
    let size = 0;
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (keptBytes < limit) {
        const part = chunk.subarray(0, limit - keptBytes);
        kept.push(part);
        keptBytes += part.length;
      }
    });
    stream.on('end', () => {
      resolve({ text: new TextDecoder().decode(Buffer.concat(kept)), size });
    });
    stream.on('error', reject);
  });
}

/** Путь без строки запроса и косой черты в конце, в нижнем регистре — как его сопоставляет Express. */
function pathOf(url: string | undefined): string {
  return (url ?? '').split('?')[0]!.replace(/\/+$/, '').toLowerCase();
}
