import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ApiError } from '../http/api-error.js';
import { type Access, ACCESS_METADATA, attachSessionUser } from './access.js';
import { readSessionToken } from './session-cookie.js';
import { SessionsService } from './sessions.service.js';

/**
 * Глобальный guard: проверяет сессию и роль по объявлению доступа маршрута (`access.ts`).
 * Нет сессии — `401 unauthorized`, другая роль — `403 forbidden`.
 * Маршрут без объявления не пропускается: забытый декоратор не открывает доступ.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionsService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<Access | undefined>(ACCESS_METADATA, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (access === undefined) {
      throw new Error(
        `Маршрут ${context.getClass().name}.${context.getHandler().name} не объявил доступ: ` +
          'нужен @Public(), @ForAnyRole() или @ForRole(...)',
      );
    }
    if (access.kind === 'public') return true;

    const request = context.switchToHttp().getRequest<Request>();
    const user = await this.sessions.touch(readSessionToken(request));
    if (user === undefined) throw ApiError.unauthorized();
    if (access.kind === 'role' && user.role !== access.role) throw ApiError.forbidden();
    attachSessionUser(request, user);
    return true;
  }
}
