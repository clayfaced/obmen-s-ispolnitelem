import { type DynamicModule, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { AuditJournalModule } from './audit/audit-journal.module.js';
import { AccessGuard } from './auth/access.guard.js';
import { AuthModule } from './auth/auth.module.js';
import { DatabaseModule } from './db/database.module.js';
import { ExecutorMessagesModule } from './executor-messages/executor-messages.module.js';
import { HealthModule } from './health/health.module.js';
import { ApiExceptionFilter } from './http/api-exception.filter.js';
import { JsonOnlyGuard } from './http/json-only.guard.js';
import { loggerModule } from './logging/logging.js';
import { QueueModule } from './queue/queue.module.js';
import { ReconciliationModule } from './reconciliation/reconciliation.module.js';
import { RecipientsModule } from './recipients/recipients.module.js';
import type { Settings } from './settings/settings.js';
import { SettingsModule } from './settings/settings.module.js';
import { TasksModule } from './tasks/tasks.module.js';
import { UnparsedMessagesModule } from './unparsed-messages/unparsed-messages.module.js';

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
        AuthModule.forRoot(settings.profile),
        RecipientsModule,
        TasksModule,
        QueueModule,
        ExecutorMessagesModule,
        UnparsedMessagesModule,
        AuditJournalModule,
        ReconciliationModule,
      ],
      providers: [
        // Ошибки — в едином формате `{ code, message, details? }`.
        { provide: APP_FILTER, useClass: ApiExceptionFilter },
        // Порядок важен: сначала сессия и роль (401, 403), затем формат тела (415).
        { provide: APP_GUARD, useClass: AccessGuard },
        { provide: APP_GUARD, useClass: JsonOnlyGuard },
      ],
    };
  }
}
