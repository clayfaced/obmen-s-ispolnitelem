import { type CanActivate, type ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ApiError } from './api-error.js';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const ANY_MEDIA_TYPE_METADATA = 'obmen:any-media-type';

/**
 * Маршрут принимает тело любого вида и сам решает, что с ним делать. Только для маршрутов,
 * которые не опираются на cookie сессии: сообщения исполнителя приходят с его токеном,
 * и неразобранное тело сохраняется, а не отвергается (ADR-0018).
 */
export const AcceptsAnyMediaType = () => SetMetadata(ANY_MEDIA_TYPE_METADATA, true);

/**
 * Изменяющие запросы принимаются только с `Content-Type: application/json`, даже без тела
 * (спецификация, «API приложения»). HTML-форма другого сайта такой запрос отправить не может.
 */
@Injectable()
export class JsonOnlyGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    if (!MUTATING_METHODS.has(request.method)) return true;
    const anyMediaType = this.reflector.getAllAndOverride<boolean | undefined>(
      ANY_MEDIA_TYPE_METADATA,
      [context.getHandler(), context.getClass()],
    );
    if (anyMediaType === true) return true;
    const mediaType = request.headers['content-type']?.split(';')[0]?.trim().toLowerCase();
    if (mediaType !== 'application/json') {
      throw new ApiError(415, 'unsupported_media_type', 'Нужен запрос в формате JSON');
    }
    return true;
  }
}
