import { Controller, Get } from '@nestjs/common';
import {
  type AuditActorList,
  type AuditList,
  type AuditListQuery,
  auditListQuerySchema,
} from '@obmen/contracts';
import { ForRole } from '../auth/access.js';
import { ZodQuery } from '../http/zod-validation.pipe.js';
import { AuditJournalService } from './audit-journal.service.js';

/** «Журнал действий» оператора: все записи по всем объектам, только для чтения (ADR-0014). */
@Controller('operator/audit')
@ForRole('operator')
export class AuditJournalController {
  constructor(private readonly journal: AuditJournalService) {}

  /** Записи по автору, виду действия и периоду, новые первыми, постранично. */
  @Get()
  list(@ZodQuery(auditListQuerySchema) query: AuditListQuery): Promise<AuditList> {
    return this.journal.list(query);
  }

  /** Авторы для фильтра: все пользователи с ролью. «Система» — группа фильтра, не пользователь. */
  @Get('actors')
  actors(): Promise<AuditActorList> {
    return this.journal.actors();
  }
}
