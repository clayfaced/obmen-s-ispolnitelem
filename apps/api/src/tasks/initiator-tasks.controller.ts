import { Controller, Get, Param, Post, Res } from '@nestjs/common';
import {
  createTaskRequestSchema,
  type InitiatorTaskCard,
  type InitiatorTaskList,
  type InitiatorTaskListQuery,
  initiatorTaskListQuerySchema,
  type SessionUser,
} from '@obmen/contracts';
import type { Response } from 'express';
import { CurrentUser, ForRole } from '../auth/access.js';
import { ZodBody, ZodQuery } from '../http/zod-validation.pipe.js';
import { InitiatorTaskListService } from './initiator-task-list.service.js';
import { type CreateTaskCommand, InitiatorTasksService } from './initiator-tasks.service.js';
import { parseTaskNumber } from './task-number.js';

/** Задания инициатора: только свои (ADR-0002). Оператор получает `403`. */
@Controller('initiator/tasks')
@ForRole('initiator')
export class InitiatorTasksController {
  constructor(
    private readonly tasks: InitiatorTasksService,
    private readonly taskList: InitiatorTaskListService,
  ) {}

  /** «Мои задания»: страница своих заданий по фильтрам и сортировке, общее число. */
  @Get()
  list(
    @ZodQuery(initiatorTaskListQuerySchema) query: InitiatorTaskListQuery,
    @CurrentUser() user: SessionUser,
  ): Promise<InitiatorTaskList> {
    return this.taskList.list(user.id, query);
  }

  /** `201` с новым заданием; повторная отправка той же формы — `200` с уже созданным. */
  @Post()
  async create(
    @ZodBody(createTaskRequestSchema) body: CreateTaskCommand,
    @CurrentUser() user: SessionUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<InitiatorTaskCard> {
    const { created, card } = await this.tasks.create(user.id, body);
    response.status(created ? 201 : 200);
    return card;
  }

  @Get(':number')
  card(@Param('number') number: string, @CurrentUser() user: SessionUser) {
    return this.tasks.card(user.id, parseTaskNumber(number));
  }
}
