import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { sql } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import { enqueueMessages, messageAbout } from '../messages/outgoing-messages.js';
import { SETTINGS } from '../settings/settings.module.js';
import type { Settings } from '../settings/settings.js';
import { Ticker } from '../shared/ticker.js';

/** Сколько операций исполняется за один шаг. */
const BATCH_SIZE = 50;

/**
 * Исполнение ждёт своего срока в БД (ADR-0019). Раз в интервал эмулятор берёт принятые
 * операции, срок которых наступил, и исполняет каждую: счётчик исполнений +1, номер платёжного
 * документа, время исполнения и сообщение с результатом — в одной транзакции.
 */
@Injectable()
export class ExecutionService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Исполнение');
  private readonly ticker: Ticker;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) settings: Settings,
  ) {
    this.ticker = new Ticker(
      settings.pollIntervalMs,
      () => this.executeDue(),
      (error) => this.logger.error({ err: error }, 'Шаг исполнения не удался'),
    );
  }

  onApplicationBootstrap(): void {
    this.ticker.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.ticker.stop();
  }

  /** Исполняет операции, срок исполнения которых наступил. */
  async executeDue(now = new Date()): Promise<void> {
    const executed = await this.db.transaction().execute(async (trx) => {
      const due = trx
        .selectFrom('operations')
        .select('operation_key')
        .where('state', '=', 'accepted')
        .where('execute_at', '<=', now)
        .orderBy('execute_at')
        .limit(BATCH_SIZE)
        .forUpdate()
        .skipLocked();
      const rows = await trx
        .updateTable('operations')
        .set((eb) => ({
          state: 'executed',
          execution_count: eb('execution_count', '+', 1),
          executed_at: now,
          execute_at: null,
          payment_document_number: sql<string>`nextval('payment_document_number_seq')::text`,
          last_message_number: eb('last_message_number', '+', 1),
        }))
        .where('operation_key', 'in', due)
        .returningAll()
        .execute();
      await enqueueMessages(trx, rows.map(messageAbout), now);
      return rows;
    });
    for (const row of executed) {
      this.logger.log(
        {
          operationKey: row.operation_key,
          executionCount: row.execution_count,
          paymentDocumentNumber: row.payment_document_number,
        },
        'Операция исполнена',
      );
    }
  }
}
