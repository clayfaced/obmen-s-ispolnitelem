import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  type ConsiderDoneRequest,
  considerDoneRequestSchema,
  type InitiatorList,
  type OperatorTaskActionRequest,
  operatorTaskActionRequestSchema,
  type OperatorTaskCard,
  type OperatorTaskList,
  type OperatorTaskListQuery,
  operatorTaskListQuerySchema,
  type QueryStateResult,
  type SessionUser,
} from '@obmen/contracts';
import { CurrentUser, ForRole } from '../auth/access.js';
import { ZodBody, ZodQuery } from '../http/zod-validation.pipe.js';
import { OperatorTaskActionsService } from './operator-task-actions.service.js';
import { OperatorTaskCardService } from './operator-task-card.service.js';
import { OperatorTaskListService } from './operator-task-list.service.js';
import { TaskNumberParam } from './task-number.js';

/**
 * Задания для оператора: «Все задания», карточка и действия над заданием. Содержание только для
 * чтения (ADR-0002); инициатор получает `403`.
 *
 * Действие — `POST :number/<действие>` с версией карточки в теле (`operatorTaskActionRequestSchema`,
 * действия с причиной расширяют её), ответ `200` — новая карточка. Порядок проверок и коды
 * ошибок — общие, в {@link OperatorTaskActionsService}.
 */
@Controller('operator/tasks')
@ForRole('operator')
export class OperatorTasksController {
  constructor(
    private readonly taskList: OperatorTaskListService,
    private readonly cards: OperatorTaskCardService,
    private readonly actions: OperatorTaskActionsService,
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
  card(@TaskNumberParam() number: number): Promise<OperatorTaskCard> {
    return this.cards.card(number);
  }

  /** «Повторить сейчас». */
  @Post(':number/retry-now')
  @HttpCode(200)
  retryNow(
    @TaskNumberParam() number: number,
    @ZodBody(operatorTaskActionRequestSchema) body: OperatorTaskActionRequest,
    @CurrentUser() user: SessionUser,
  ): Promise<OperatorTaskCard> {
    return this.actions.retryNow(number, { operatorId: user.id, version: body.version });
  }

  /** «Запросить состояние»: исполнитель отвечает прямо в запросе; ответ — карточка и итог запроса. */
  @Post(':number/query-state')
  @HttpCode(200)
  queryState(
    @TaskNumberParam() number: number,
    @ZodBody(operatorTaskActionRequestSchema) body: OperatorTaskActionRequest,
    @CurrentUser() user: SessionUser,
  ): Promise<QueryStateResult> {
    return this.actions.queryState(number, { operatorId: user.id, version: body.version });
  }

  /** «Считать выполненным» с обязательной причиной. */
  @Post(':number/consider-done')
  @HttpCode(200)
  considerDone(
    @TaskNumberParam() number: number,
    @ZodBody(considerDoneRequestSchema) body: ConsiderDoneRequest,
    @CurrentUser() user: SessionUser,
  ): Promise<OperatorTaskCard> {
    return this.actions.considerDone(
      number,
      { operatorId: user.id, version: body.version },
      body.reason,
    );
  }

  /** «Возобновить доставку». */
  @Post(':number/resume')
  @HttpCode(200)
  resume(
    @TaskNumberParam() number: number,
    @ZodBody(operatorTaskActionRequestSchema) body: OperatorTaskActionRequest,
    @CurrentUser() user: SessionUser,
  ): Promise<OperatorTaskCard> {
    return this.actions.resume(number, { operatorId: user.id, version: body.version });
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
