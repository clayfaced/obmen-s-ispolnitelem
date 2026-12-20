import { Module } from '@nestjs/common';
import { FaultsModule } from '../faults/faults.module.js';
import { ExecutionService } from './execution.service.js';

@Module({ imports: [FaultsModule], providers: [ExecutionService] })
export class ExecutionModule {}
