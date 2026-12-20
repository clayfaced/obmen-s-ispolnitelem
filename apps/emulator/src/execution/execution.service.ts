import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type Kysely, sql } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB, FaultKind } from '../db/schema.js';
import { FaultsService } from '../faults/faults.service.js';
import {
  enqueueMessages,
  type ExecutorMessage,
  messageAbout,
  type OutgoingMessage,
} from '../messages/outgoing-messages.js';
import type { OperationRow } from '../operations/operation-view.js';
import { SETTINGS } from '../settings/settings.module.js';
import type { Settings } from '../settings/settings.js';
import { Ticker } from '../shared/ticker.js';

/** Сколько операций исполняется за один шаг. */
const BATCH_SIZE = 50;

/** Отказ, который сбой «противоречивый итог» присылает после результата. */
const CONTRADICTION = {
  code: 'payment_returned',
  message: 'Выплата возвращена банком получателя: счёт закрыт',
};

/**
 * Исполнение ждёт своего срока в БД (ADR-0019). Раз в интервал эмулятор берёт принятые
 * операции, срок которых наступил, и исполняет каждую: счётчик исполнений +1, номер платёжного
 * документа, время исполнения и сообщение с результатом — в одной транзакции.
 *
 * Сбои пульта, которые касаются исполнения (ADR-0010): «задержка результата» сдвигает
 * наступивший срок, «повтор результата» ставит в очередь вторую отправку того же результата,
 * «противоречивый итог» — отказ со следующим номером после результата.
 */
@Injectable()
export class ExecutionService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Исполнение');
  private readonly ticker: Ticker;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) settings: Settings,
    private readonly faults: FaultsService,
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
      const due = await trx
        .selectFrom('operations')
        .select('operation_key')
        .where('state', '=', 'accepted')
        .where('execute_at', '<=', now)
        .orderBy('execute_at')
        .limit(BATCH_SIZE)
        .forUpdate()
        .skipLocked()
        .execute();
      if (due.length === 0) return [];
      const faults = await this.faults.activeKinds(trx);

      const keys: string[] = [];
      for (const { operation_key: key } of due) {
        const delay = faults.has('result_delay')
          ? await this.faults.take('result_delay', key, trx)
          : null;
        if (!delay) {
          keys.push(key);
          continue;
        }
        const executeAt = new Date(now.getTime() + (delay.delay_seconds ?? 0) * 1_000);
        await trx
          .updateTable('operations')
          .set({ execute_at: executeAt })
          .where('operation_key', '=', key)
          .execute();
        this.logger.log(
          { operationKey: key, executeAt },
          'Исполнение отложено: сбой «задержка результата»',
        );
      }
      if (keys.length === 0) return [];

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
        .where('operation_key', 'in', keys)
        .returningAll()
        .execute();
      const messages: OutgoingMessage[] = [];
      for (const row of rows) {
        messages.push(...(await this.messagesAfterExecution(trx, row, faults)));
      }
      await enqueueMessages(trx, messages, now);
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

  /** Сообщение с результатом и то, что к нему добавляют сбои. */
  private async messagesAfterExecution(
    trx: Kysely<DB>,
    row: OperationRow,
    faults: ReadonlySet<FaultKind>,
  ): Promise<OutgoingMessage[]> {
    const result = messageAbout(row);
    const messages: OutgoingMessage[] = [{ message: result }];
    const take = (kind: 'duplicate_result' | 'contradictory_outcome') =>
      faults.has(kind) ? this.faults.take(kind, row.operation_key, trx) : null;
    if (await take('duplicate_result')) {
      messages.push({ message: result, faults: ['duplicate_result'] });
    }
    if (await take('contradictory_outcome')) {
      // Состояние операции не меняется: исполнитель противоречит сам себе только сообщением.
      const contradiction: ExecutorMessage = {
        operationKey: row.operation_key,
        messageNumber: row.last_message_number + 1,
        kind: 'rejection',
        rejection: CONTRADICTION,
      };
      messages.push({ message: contradiction, faults: ['contradictory_outcome'] });
    }
    return messages;
  }
}
