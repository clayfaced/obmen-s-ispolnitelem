import { Module } from '@nestjs/common';
import { UnparsedMessagesController } from './unparsed-messages.controller.js';
import { UnparsedMessagesService } from './unparsed-messages.service.js';

/** Неразобранные сообщения исполнителя: экран оператора и «Отметить разобранным». */
@Module({
  controllers: [UnparsedMessagesController],
  providers: [UnparsedMessagesService],
})
export class UnparsedMessagesModule {}
