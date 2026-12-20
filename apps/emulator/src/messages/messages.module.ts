import { Module } from '@nestjs/common';
import { FaultsModule } from '../faults/faults.module.js';
import { MessageSenderService } from './message-sender.service.js';

@Module({ imports: [FaultsModule], providers: [MessageSenderService] })
export class MessagesModule {}
