import { Module } from '@nestjs/common';
import { OperationsModule } from '../operations/operations.module.js';
import { ConsoleController } from './console.controller.js';

/** API пульта эмулятора. Сам пульт — `public/index.html`. */
@Module({ imports: [OperationsModule], controllers: [ConsoleController] })
export class ConsoleModule {}
