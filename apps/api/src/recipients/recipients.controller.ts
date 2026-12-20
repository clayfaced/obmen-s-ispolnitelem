import { Controller, Get } from '@nestjs/common';
import {
  type RecipientList,
  type RecipientSearchQuery,
  recipientSearchQuerySchema,
} from '@obmen/contracts';
import { ForAnyRole } from '../auth/access.js';
import { ZodQuery } from '../http/zod-validation.pipe.js';
import { RecipientsService } from './recipients.service.js';

/**
 * Справочник получателей. Нужен форме инициатора; оператору тоже открыт: справочник не секретен,
 * а фильтр «Все задания» ищет по получателю.
 */
@Controller('recipients')
@ForAnyRole()
export class RecipientsController {
  constructor(private readonly recipients: RecipientsService) {}

  @Get()
  async search(
    @ZodQuery(recipientSearchQuerySchema) query: RecipientSearchQuery,
  ): Promise<RecipientList> {
    return { items: await this.recipients.search(query.q) };
  }
}
