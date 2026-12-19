import { Module } from '@nestjs/common';
import {
  OperatorCountersController,
  OperatorQueueController,
} from './operator-queue.controller.js';
import { OperatorQueueService } from './operator-queue.service.js';

/** Очередь оператора и счётчики навигации оператора. */
@Module({
  controllers: [OperatorQueueController, OperatorCountersController],
  providers: [OperatorQueueService],
})
export class QueueModule {}
