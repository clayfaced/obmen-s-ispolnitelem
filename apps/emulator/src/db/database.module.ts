import {
  type DynamicModule,
  Global,
  Inject,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { createDatabase, type Database } from './database.js';
import { migrateToLatest } from './migrate.js';

/** Токен для внедрения подключения к БД: `@Inject(DATABASE) db: Database`. */
export const DATABASE = Symbol('DATABASE');

/**
 * Подключение к БД эмулятора. При старте эмулятор сам применяет свои миграции:
 * в его БД пишет только он (ADR-0019).
 */
@Global()
@Module({})
export class DatabaseModule implements OnApplicationShutdown {
  static forRoot(connectionString: string): DynamicModule {
    return {
      module: DatabaseModule,
      providers: [
        {
          provide: DATABASE,
          useFactory: async () => {
            const db = createDatabase(connectionString);
            await migrateToLatest(db);
            return db;
          },
        },
      ],
      exports: [DATABASE],
    };
  }

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async onApplicationShutdown(): Promise<void> {
    await this.db.destroy();
  }
}
