import { Module } from '@nestjs/common';
import { AuditJournalController } from './audit-journal.controller.js';
import { AuditJournalService } from './audit-journal.service.js';

/** Экран «Журнал действий» оператора. Записи пишут сами действия через `appendAudit`. */
@Module({
  controllers: [AuditJournalController],
  providers: [AuditJournalService],
})
export class AuditJournalModule {}
