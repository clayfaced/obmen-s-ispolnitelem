import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import {
  type ResolveUnparsedMessageRequest,
  resolveUnparsedMessageRequestSchema,
  type SessionUser,
  type UnparsedMessage,
  type UnparsedMessageList,
  type UnparsedMessageListQuery,
  unparsedMessageListQuerySchema,
} from '@obmen/contracts';
import { CurrentUser, ForRole } from '../auth/access.js';
import { RowIdParam } from '../http/row-id-param.js';
import { ZodBody, ZodQuery } from '../http/zod-validation.pipe.js';
import { UnparsedMessagesService } from './unparsed-messages.service.js';

/** «Неразобранные сообщения» оператора: список по фильтру и разбор с комментарием. */
@Controller('operator/unparsed-messages')
@ForRole('operator')
export class UnparsedMessagesController {
  constructor(private readonly messages: UnparsedMessagesService) {}

  /** «Не разобраны», «Разобраны» или «Все», новые первыми, постранично. */
  @Get()
  list(
    @ZodQuery(unparsedMessageListQuerySchema) query: UnparsedMessageListQuery,
  ): Promise<UnparsedMessageList> {
    return this.messages.list(query);
  }

  /** «Отметить разобранным» с обязательным комментарием. Ответ — сообщение с разбором. */
  @Post(':id/resolve')
  @HttpCode(200)
  resolve(
    @RowIdParam('Неразобранное сообщение не найдено') id: string,
    @ZodBody(resolveUnparsedMessageRequestSchema) body: ResolveUnparsedMessageRequest,
    @CurrentUser() operator: SessionUser,
  ): Promise<UnparsedMessage> {
    return this.messages.resolve(id, operator, body.comment);
  }
}
