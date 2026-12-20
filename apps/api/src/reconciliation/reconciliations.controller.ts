import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  type ReconciliationRun,
  type ReconciliationRunList,
  type ReconciliationRunListQuery,
  reconciliationRunListQuerySchema,
  type SessionUser,
  type StartReconciliationRequest,
  startReconciliationRequestSchema,
} from '@obmen/contracts';
import { CurrentUser, ForRole } from '../auth/access.js';
import { RowIdParam } from '../http/row-id-param.js';
import { ZodBody, ZodQuery } from '../http/zod-validation.pipe.js';
import { ReconciliationRunsService } from './reconciliation-runs.service.js';
import { ReconciliationService } from './reconciliation.service.js';

/** Сверка (ADR-0009): запуск за период, история запусков и страница запуска. Только для оператора. */
@Controller('operator/reconciliations')
@ForRole('operator')
export class ReconciliationsController {
  constructor(
    private readonly reconciliation: ReconciliationService,
    private readonly runs: ReconciliationRunsService,
  ) {}

  /**
   * Сверка за период выполняется прямо в запросе; ответ `201` — запуск с итогами. Если
   * исполнитель не отдал список операций, запуск «не завершён» и объясняет почему.
   */
  @Post()
  @HttpCode(201)
  async start(
    @ZodBody(startReconciliationRequestSchema) body: StartReconciliationRequest,
    @CurrentUser() operator: SessionUser,
  ): Promise<ReconciliationRun> {
    const id = await this.reconciliation.start(operator.id, {
      from: new Date(body.from),
      to: new Date(body.to),
    });
    return this.runs.run(id);
  }

  /** История запусков, новые первыми: кто, когда, за какой период, итоги и что не разобрано. */
  @Get()
  list(
    @ZodQuery(reconciliationRunListQuerySchema) query: ReconciliationRunListQuery,
  ): Promise<ReconciliationRunList> {
    return this.runs.list(query);
  }

  /** Запуск: итоги по категориям и несовпадения с разбором каждого расхождения. */
  @Get(':id')
  run(@RowIdParam('Запуск сверки не найден') id: string): Promise<ReconciliationRun> {
    return this.runs.run(id);
  }
}
