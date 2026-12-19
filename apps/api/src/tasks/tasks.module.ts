import { Module } from '@nestjs/common';
import { InitiatorCountersController } from './initiator-counters.controller.js';
import { InitiatorTaskListService } from './initiator-task-list.service.js';
import { InitiatorTasksController } from './initiator-tasks.controller.js';
import { InitiatorTasksService } from './initiator-tasks.service.js';

/**
 * Задания: создание, карточка, список «Мои задания» и счётчик инициатора. Списки и карточка
 * оператора добавляются сюда же.
 */
@Module({
  controllers: [InitiatorTasksController, InitiatorCountersController],
  providers: [InitiatorTasksService, InitiatorTaskListService],
})
export class TasksModule {}
