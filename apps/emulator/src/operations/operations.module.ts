import { Module } from '@nestjs/common';
import { RulesService } from './rules.service.js';

/** Правила исполнителя: общие для регистрации и пульта. */
@Module({ providers: [RulesService], exports: [RulesService] })
export class OperationsModule {}
