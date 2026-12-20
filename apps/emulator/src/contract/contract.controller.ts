import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import { type OperationStateView, toOperationState } from '../operations/operation-view.js';
import { AttemptRequest, describeIssues, OperationKey } from './attempt-request.js';
import { ContractError } from './contract-error.js';
import { listOperations, type OperationPage } from './operation-list.js';
import { type AttemptResponse, RegistrationService } from './registration.service.js';
import { TokenGuard } from './token.guard.js';
import { UnavailabilityGuard } from './unavailability.guard.js';

/**
 * Контракт с исполнителем (ADR-0018): попытка и запрос состояния по ключу операции, список
 * операций за период для сверки.
 * Описание контракта в OpenAPI — `public/openapi.yaml`, эмулятор отдаёт его по `/openapi.yaml`.
 */
@Controller('v1/operations')
@UseGuards(UnavailabilityGuard, TokenGuard)
export class ContractController {
  constructor(
    private readonly registration: RegistrationService,
    @Inject(DATABASE) private readonly db: Database,
  ) {}

  @Post(':operationKey/attempts')
  @HttpCode(200)
  async attempt(
    @Param('operationKey') operationKeyParam: string,
    @Body() body: unknown,
  ): Promise<AttemptResponse> {
    const operationKey = OperationKey.safeParse(operationKeyParam);
    if (!operationKey.success) {
      throw ContractError.format('Запрос не разобран: ключ операции должен быть UUID');
    }
    const attempt = AttemptRequest.safeParse(body);
    if (!attempt.success) {
      throw ContractError.format(`Запрос не разобран: ${describeIssues(attempt.error)}`);
    }
    return this.registration.receive(operationKey.data, attempt.data);
  }

  /** Операции, зарегистрированные в периоде, со счётчиком исполнений — для сверки (ADR-0009). */
  @Get()
  list(@Query() query: unknown): Promise<OperationPage> {
    return listOperations(this.db, query);
  }

  @Get(':operationKey')
  async state(@Param('operationKey') operationKeyParam: string): Promise<OperationStateView> {
    const operationKey = OperationKey.safeParse(operationKeyParam);
    const row = operationKey.success
      ? await this.db
          .selectFrom('operations')
          .selectAll()
          .where('operation_key', '=', operationKey.data)
          .executeTakeFirst()
      : undefined;
    if (!row) {
      throw new ContractError(HttpStatus.NOT_FOUND, 'operation_not_found', 'Такой операции нет');
    }
    return toOperationState(row);
  }
}
