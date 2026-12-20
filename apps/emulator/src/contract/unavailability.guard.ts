import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { FaultsService } from '../faults/faults.service.js';
import { OperationKey } from './attempt-request.js';
import { ContractError } from './contract-error.js';

/**
 * Сбой «недоступность» (ADR-0010): `503` на все запросы контракта, раньше проверки токена —
 * так отвечает недоступный сервис. Срабатывание — один запрос: попытка или запрос состояния.
 */
@Injectable()
export class UnavailabilityGuard implements CanActivate {
  constructor(private readonly faults: FaultsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const operationKey = OperationKey.safeParse(request.params.operationKey);
    const fault = await this.faults.take(
      'unavailable',
      operationKey.success ? operationKey.data : null,
    );
    if (fault) {
      throw new ContractError(
        HttpStatus.SERVICE_UNAVAILABLE,
        'unavailable',
        'Исполнитель недоступен',
      );
    }
    return true;
  }
}
