import { Module } from '@nestjs/common';
import { FaultsModule } from '../faults/faults.module.js';
import { OperationsModule } from '../operations/operations.module.js';
import { ConsoleController } from './console.controller.js';
import { FaultsController } from './faults.controller.js';

/** API пульта эмулятора. Сам пульт — `public/index.html`. */
@Module({
  imports: [OperationsModule, FaultsModule],
  controllers: [ConsoleController, FaultsController],
})
export class ConsoleModule {}
