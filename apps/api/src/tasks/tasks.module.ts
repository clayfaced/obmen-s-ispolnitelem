import { Module } from '@nestjs/common';
import { InitiatorCountersController } from './initiator-counters.controller.js';
import { InitiatorTaskListService } from './initiator-task-list.service.js';
import { InitiatorTasksController } from './initiator-tasks.controller.js';
import { InitiatorTasksService } from './initiator-tasks.service.js';
import { OperatorTaskCardService } from './operator-task-card.service.js';
import { OperatorTaskListService } from './operator-task-list.service.js';
import {
  OperatorInitiatorsController,
  OperatorTasksController,
} from './operator-tasks.controller.js';

/**
 * Задания: создание, карточка, список «Мои задания» и счётчик инициатора; «Все задания»
 * и карточка оператора.
 */
@Module({
  controllers: [
    InitiatorTasksController,
    InitiatorCountersController,
    OperatorTasksController,
    OperatorInitiatorsController,
  ],
  providers: [
    InitiatorTasksService,
    InitiatorTaskListService,
    OperatorTaskListService,
    OperatorTaskCardService,
  ],
})
export class TasksModule {}
