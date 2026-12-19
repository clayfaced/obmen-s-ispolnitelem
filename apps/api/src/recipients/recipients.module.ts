import { Module } from '@nestjs/common';
import { RecipientsController } from './recipients.controller.js';
import { RecipientsService } from './recipients.service.js';

/** Справочник получателей (ADR-0015): только чтение, заполняется демо-данными. */
@Module({
  controllers: [RecipientsController],
  providers: [RecipientsService],
})
export class RecipientsModule {}
