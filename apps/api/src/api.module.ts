import { type DynamicModule, Module } from '@nestjs/common';
import { DatabaseModule } from './db/database.module.js';
import { HealthModule } from './health/health.module.js';
import { loggerModule } from './logging/logging.js';
import type { Settings } from './settings/settings.js';
import { SettingsModule } from './settings/settings.module.js';

/** Корневой модуль API. Модули областей подключаются здесь. */
@Module({})
export class ApiModule {
  static forRoot(settings: Settings): DynamicModule {
    return {
      module: ApiModule,
      imports: [
        SettingsModule.forRoot(settings),
        loggerModule(settings.logLevel, 'api'),
        DatabaseModule.forRoot(settings.databaseUrl),
        HealthModule,
      ],
    };
  }
}
