import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { FaultsModule } from '../faults/faults.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { AttemptHolds } from './attempt-holds.js';
import { ContractExceptionFilter } from './contract-error.js';
import { ContractController } from './contract.controller.js';
import { RegistrationService } from './registration.service.js';
import { TokenGuard } from './token.guard.js';
import { UnavailabilityGuard } from './unavailability.guard.js';

/** Контракт с исполнителем: попытка и запрос состояния. */
@Module({
  imports: [OperationsModule, FaultsModule],
  controllers: [ContractController],
  providers: [
    RegistrationService,
    AttemptHolds,
    TokenGuard,
    UnavailabilityGuard,
    { provide: APP_FILTER, useClass: ContractExceptionFilter },
  ],
})
export class ContractModule {}
