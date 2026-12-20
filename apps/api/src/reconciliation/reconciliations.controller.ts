import { Controller, Get, HttpCode, Param, type PipeTransform, Post } from '@nestjs/common';
import {
  type ReconciliationRun,
  type ReconciliationRunList,
  type ReconciliationRunListQuery,
  reconciliationRunListQuerySchema,
  type SessionUser,
  startReconciliationRequestSchema,
} from '@obmen/contracts';
import { CurrentUser, ForRole } from '../auth/access.js';
import { ApiError } from '../http/api-error.js';
import { ZodBody, ZodQuery } from '../http/zod-validation.pipe.js';
import { ReconciliationRunsService } from './reconciliation-runs.service.js';
import { ReconciliationService } from './reconciliation.service.js';

/** Идентификатор запуска из адреса: `bigint` строкой. Не идентификатор — такого запуска нет. */
class RunIdPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (typeof value !== 'string' || !/^[1-9]\d{0,17}$/.test(value)) {
      throw ApiError.notFound('Запуск сверки не найден');
    }
    return value;
  }
}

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
    @ZodBody(startReconciliationRequestSchema) body: { from: string; to: string },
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
  run(@Param('id', new RunIdPipe()) id: string): Promise<ReconciliationRun> {
    return this.runs.run(id);
  }
}
