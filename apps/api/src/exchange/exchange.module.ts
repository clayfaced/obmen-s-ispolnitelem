import { Module } from '@nestjs/common';
import { DeliveryService } from './delivery.service.js';
import { ExecutorClient } from './executor-client.js';

/**
 * Обмен с исполнителем: клиент контракта (ADR-0018) и доставка в три шага (ADR-0020).
 * Цикл фонового процесса живёт в модуле фонового процесса; API пользуется клиентом напрямую.
 */
@Module({
  providers: [ExecutorClient, DeliveryService],
  exports: [ExecutorClient, DeliveryService],
})
export class ExchangeModule {}
