import { Controller, Get } from '@nestjs/common';
import {
  type CompletionReport,
  type CompletionReportQuery,
  completionReportQuerySchema,
  type SessionUser,
} from '@obmen/contracts';
import { CurrentUser, ForRole } from '../auth/access.js';
import { ZodQuery } from '../http/zod-validation.pipe.js';
import { CompletionReportService } from './completion-report.service.js';

/** Отчёт о выполнении: только по своим заданиям (ADR-0002). Оператор получает `403`. */
@Controller('initiator/report')
@ForRole('initiator')
export class CompletionReportController {
  constructor(private readonly reports: CompletionReportService) {}

  @Get()
  report(
    @ZodQuery(completionReportQuerySchema) query: CompletionReportQuery,
    @CurrentUser() user: SessionUser,
  ): Promise<CompletionReport> {
    return this.reports.report(user.id, query);
  }
}
