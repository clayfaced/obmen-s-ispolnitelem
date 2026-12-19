import { Controller, Get, Param } from '@nestjs/common';
import {
  type InitiatorList,
  type OperatorTaskCard,
  type OperatorTaskList,
  type OperatorTaskListQuery,
  operatorTaskListQuerySchema,
} from '@obmen/contracts';
import { ForRole } from '../auth/access.js';
import { ZodQuery } from '../http/zod-validation.pipe.js';
import { OperatorTaskCardService } from './operator-task-card.service.js';
import { OperatorTaskListService } from './operator-task-list.service.js';
import { parseTaskNumber } from './task-number.js';

/**
 * Задания для оператора: «Все задания» и карточка. Содержание только для чтения (ADR-0002);
 * инициатор получает `403`. Действия над заданием добавляет волна 2.
 */
@Controller('operator/tasks')
@ForRole('operator')
export class OperatorTasksController {
  constructor(
    private readonly taskList: OperatorTaskListService,
    private readonly cards: OperatorTaskCardService,
  ) {}

  /** «Все задания»: страница по фильтрам и сортировке, общее число. */
  @Get()
  list(
    @ZodQuery(operatorTaskListQuerySchema) query: OperatorTaskListQuery,
  ): Promise<OperatorTaskList> {
    return this.taskList.list(query);
  }

  /** Карточка задания с журналом обмена; несуществующее — `404`. */
  @Get(':number')
  card(@Param('number') number: string): Promise<OperatorTaskCard> {
    return this.cards.card(parseTaskNumber(number));
  }
}

/** Инициаторы для фильтра «Всех заданий». */
@Controller('operator/initiators')
@ForRole('operator')
export class OperatorInitiatorsController {
  constructor(private readonly taskList: OperatorTaskListService) {}

  @Get()
  list(): Promise<InitiatorList> {
    return this.taskList.initiators();
  }
}
