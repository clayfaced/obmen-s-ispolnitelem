import { Module } from '@nestjs/common';
import { ExchangeModule } from '../exchange/exchange.module.js';
import { ReconciliationRunsService } from './reconciliation-runs.service.js';
import { ReconciliationService } from './reconciliation.service.js';
import { ReconciliationsController } from './reconciliations.controller.js';

/** Сверка с исполнителем (ADR-0009): запуск, автоприменение сведений и страница запуска. */
@Module({
  imports: [ExchangeModule],
  controllers: [ReconciliationsController],
  providers: [ReconciliationService, ReconciliationRunsService],
})
export class ReconciliationModule {}
