import { Module } from '@nestjs/common';
import { ExecutorMessagesController } from './executor-messages.controller.js';
import { ExecutorMessagesService } from './executor-messages.service.js';
import { ExecutorTokenGuard } from './executor-token.guard.js';

/** Входящие сообщения исполнителя: квитанции, результаты и отказы, которые он присылает сам. */
@Module({
  controllers: [ExecutorMessagesController],
  providers: [ExecutorMessagesService, ExecutorTokenGuard],
})
export class ExecutorMessagesModule {}
