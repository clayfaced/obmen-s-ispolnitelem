import { Module } from '@nestjs/common';
import { ExecutionService } from './execution.service.js';

@Module({ providers: [ExecutionService] })
export class ExecutionModule {}
