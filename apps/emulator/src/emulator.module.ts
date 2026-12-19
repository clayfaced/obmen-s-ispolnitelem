import { type DynamicModule, Module } from '@nestjs/common';
import { ContractModule } from './contract/contract.module.js';
import { DatabaseModule } from './db/database.module.js';
import { HealthModule } from './health/health.module.js';
import { loggerModule } from './logging/logging.js';
import type { Settings } from './settings/settings.js';
import { SettingsModule } from './settings/settings.module.js';

/** Корневой модуль эмулятора исполнителя. */
@Module({})
export class EmulatorModule {
  static forRoot(settings: Settings): DynamicModule {
    return {
      module: EmulatorModule,
      imports: [
        SettingsModule.forRoot(settings),
        loggerModule(settings.logLevel),
        DatabaseModule.forRoot(settings.databaseUrl),
        HealthModule,
        ContractModule,
      ],
    };
  }
}
