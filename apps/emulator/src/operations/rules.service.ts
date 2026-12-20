import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB } from '../db/schema.js';
import { SETTINGS } from '../settings/settings.module.js';
import type { Settings } from '../settings/settings.js';
import type { ExecutorRules } from './rules.js';

/**
 * Правила исполнителя хранятся в его БД одной строкой. При старте строка записывается
 * из настроек окружения, а регистрация читает её в своей транзакции.
 */
@Injectable()
export class RulesService implements OnModuleInit {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  async onModuleInit(): Promise<void> {
    const { executionDelaySeconds, amountLimitKopecks, blockedRecipientCodes } =
      this.settings.rules;
    const values = {
      execution_delay_seconds: executionDelaySeconds,
      amount_limit_kopecks: amountLimitKopecks,
      blocked_recipient_codes: blockedRecipientCodes,
      updated_at: new Date(),
    };
    await this.db
      .insertInto('settings')
      .values({ id: true, ...values })
      .onConflict((oc) => oc.column('id').doUpdateSet(values))
      .execute();
  }

  async read(db: Kysely<DB> = this.db): Promise<ExecutorRules> {
    const row = await db.selectFrom('settings').selectAll().executeTakeFirstOrThrow();
    return {
      executionDelaySeconds: row.execution_delay_seconds,
      amountLimitKopecks: Number(row.amount_limit_kopecks),
      blockedRecipientCodes: row.blocked_recipient_codes,
    };
  }
}
