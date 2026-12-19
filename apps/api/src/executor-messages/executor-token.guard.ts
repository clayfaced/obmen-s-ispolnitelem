import { createHash, timingSafeEqual } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import type { Request } from 'express';
import { ApiError } from '../http/api-error.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';

const digest = (token: string) => createHash('sha256').update(token).digest();

/**
 * Маршруты исполнителя: общий статический токен в `Authorization: Bearer …` вместо сессии
 * (ADR-0018). Нет токена или он неверный — `401`, запрос не обрабатывается.
 */
@Injectable()
export class ExecutorTokenGuard implements CanActivate {
  private readonly logger = new Logger('Обмен');
  private readonly expected: Buffer;

  constructor(@Inject(SETTINGS) settings: Settings) {
    this.expected = digest(settings.executor.token);
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const token = /^Bearer (.+)$/i.exec(request.headers.authorization ?? '')?.[1];
    // Сравниваются хеши: одинаковая длина и время сравнения не зависит от совпавшей части.
    if (token !== undefined && timingSafeEqual(digest(token), this.expected)) return true;

    // Адрес и путь запроса лог получает сам (pino-http), сам токен не пишется.
    this.logger.error(
      { tokenPresent: token !== undefined },
      'Запрос исполнителя отклонён: нет токена или он неверный, проверьте настройки обмена',
    );
    throw new ApiError(401, 'unauthorized', 'Нужен токен исполнителя');
  }
}
