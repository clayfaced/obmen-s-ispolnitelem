import { Module } from '@nestjs/common';
import { InitiatorTasksController } from './initiator-tasks.controller.js';
import { InitiatorTasksService } from './initiator-tasks.service.js';

/** Задания: создание и карточка инициатора. Списки и карточка оператора добавляются сюда же. */
@Module({
  controllers: [InitiatorTasksController],
  providers: [InitiatorTasksService],
})
export class TasksModule {}
