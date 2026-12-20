import { Module } from '@nestjs/common';
import { ExchangeModule } from '../exchange/exchange.module.js';
import { CompletionReportController } from './completion-report.controller.js';
import { CompletionReportService } from './completion-report.service.js';
import { InitiatorCountersController } from './initiator-counters.controller.js';
import { InitiatorTaskListService } from './initiator-task-list.service.js';
import { InitiatorTasksController } from './initiator-tasks.controller.js';
import { InitiatorTasksService } from './initiator-tasks.service.js';
import { OperatorTaskActionsService } from './operator-task-actions.service.js';
import { OperatorTaskCardService } from './operator-task-card.service.js';
import { OperatorTaskListService } from './operator-task-list.service.js';
import {
  OperatorInitiatorsController,
  OperatorTasksController,
} from './operator-tasks.controller.js';
import { QueueRecordsController } from './queue-records.controller.js';
import { QueueRecordsService } from './queue-records.service.js';

/**
 * Задания: создание, карточка, список «Мои задания» и счётчик инициатора; «Все задания»
 * и карточка оператора, действия оператора над заданием и разбор записей очереди; отчёт
 * о выполнении.
 */
@Module({
  // Клиент исполнителя: «Запросить состояние» зовёт исполнителя прямо в запросе оператора.
  imports: [ExchangeModule],
  controllers: [
    InitiatorTasksController,
    InitiatorCountersController,
    OperatorTasksController,
    OperatorInitiatorsController,
    CompletionReportController,
    QueueRecordsController,
  ],
  providers: [
    InitiatorTasksService,
    InitiatorTaskListService,
    OperatorTaskListService,
    OperatorTaskCardService,
    OperatorTaskActionsService,
    CompletionReportService,
    QueueRecordsService,
  ],
})
export class TasksModule {}
