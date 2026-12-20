import { Controller, Get } from '@nestjs/common';
import type { OperatorCounters, OperatorQueue } from '@obmen/contracts';
import { ForRole } from '../auth/access.js';
import { OperatorQueueService } from './operator-queue.service.js';

/** Очередь оператора: шесть групп по причинам, внутри старые первыми. */
@Controller('operator/queue')
@ForRole('operator')
export class OperatorQueueController {
  constructor(private readonly queue: OperatorQueueService) {}

  @Get()
  groups(): Promise<OperatorQueue> {
    return this.queue.queue();
  }
}

/** Счётчики оператора для навигации: очередь по причинам и неразобранные сообщения. */
@Controller('operator/counters')
@ForRole('operator')
export class OperatorCountersController {
  constructor(private readonly queue: OperatorQueueService) {}

  @Get()
  counters(): Promise<OperatorCounters> {
    return this.queue.counters();
  }
}
