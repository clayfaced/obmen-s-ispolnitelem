import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { OperationsModule } from '../operations/operations.module.js';
import { ContractExceptionFilter } from './contract-error.js';
import { ContractController } from './contract.controller.js';
import { RegistrationService } from './registration.service.js';
import { TokenGuard } from './token.guard.js';

/** Контракт с исполнителем: попытка и запрос состояния. */
@Module({
  imports: [OperationsModule],
  controllers: [ContractController],
  providers: [
    RegistrationService,
    TokenGuard,
    { provide: APP_FILTER, useClass: ContractExceptionFilter },
  ],
})
export class ContractModule {}
