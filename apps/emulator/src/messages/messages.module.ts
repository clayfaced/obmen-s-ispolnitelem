import { Module } from '@nestjs/common';
import { MessageSenderService } from './message-sender.service.js';

@Module({ providers: [MessageSenderService] })
export class MessagesModule {}
