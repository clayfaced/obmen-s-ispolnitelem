import { createHash, timingSafeEqual } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import { SETTINGS } from '../settings/settings.module.js';
import type { Settings } from '../settings/settings.js';
import { ContractError } from './contract-error.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/** Общий статический токен в `Authorization: Bearer …`. Это не промышленная защита (ADR-0018). */
@Injectable()
export class TokenGuard implements CanActivate {
  private readonly expected: Buffer;

  constructor(@Inject(SETTINGS) settings: Settings) {
    this.expected = digest(`Bearer ${settings.executorToken}`);
  }

  canActivate(context: ExecutionContext): boolean {
    const header = context.switchToHttp().getRequest<Request>().headers.authorization ?? '';
    if (!timingSafeEqual(digest(header), this.expected)) {
      throw new ContractError(HttpStatus.UNAUTHORIZED, 'unauthorized', 'Неверный токен');
    }
    return true;
  }
}
