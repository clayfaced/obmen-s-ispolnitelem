import { Module } from '@nestjs/common';
import { FaultsService } from './faults.service.js';

/** Сбои пульта: их включает API пульта, а срабатывают они в контракте, исполнении и отправке. */
@Module({ providers: [FaultsService], exports: [FaultsService] })
export class FaultsModule {}
