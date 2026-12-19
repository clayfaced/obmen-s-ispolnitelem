import { type DynamicModule, Module } from '@nestjs/common';
import { DatabaseModule } from '../db/database.module.js';
import { loggerModule } from '../logging/logging.js';
import type { Settings } from '../settings/settings.js';
import { SettingsModule } from '../settings/settings.module.js';
import { WorkerProcess } from './worker-process.js';

/** Корневой модуль фонового процесса: тот же код, что у API, но без HTTP (ADR-0020). */
@Module({})
export class WorkerModule {
  static forRoot(settings: Settings): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        SettingsModule.forRoot(settings),
        loggerModule(settings.logLevel, 'worker'),
        DatabaseModule.forRoot(settings.databaseUrl),
      ],
      providers: [WorkerProcess],
    };
  }
}
