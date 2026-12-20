import { Controller, Get } from '@nestjs/common';
import type { InitiatorCounters, SessionUser } from '@obmen/contracts';
import { CurrentUser, ForRole } from '../auth/access.js';
import { InitiatorTaskListService } from './initiator-task-list.service.js';

/** Счётчики инициатора для навигации: «Требуют моего действия». */
@Controller('initiator/counters')
@ForRole('initiator')
export class InitiatorCountersController {
  constructor(private readonly tasks: InitiatorTaskListService) {}

  @Get()
  counters(@CurrentUser() user: SessionUser): Promise<InitiatorCounters> {
    return this.tasks.counters(user.id);
  }
}
