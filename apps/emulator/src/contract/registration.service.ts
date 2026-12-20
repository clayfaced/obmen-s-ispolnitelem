import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { AttemptOutcome, DB, FaultKind } from '../db/schema.js';
import { FaultsService } from '../faults/faults.service.js';
import { enqueueMessages, messageAbout } from '../messages/outgoing-messages.js';
import {
  type OperationRow,
  type OperationStateView,
  toOperationState,
} from '../operations/operation-view.js';
import { checkPayout } from '../operations/rules.js';
import { RulesService } from '../operations/rules.service.js';
import { AttemptHolds } from './attempt-holds.js';
import type { AttemptRequest } from './attempt-request.js';
import { ConnectionDropped, ContractError } from './contract-error.js';

/** Ответ на попытку (контракт, часть 1). */
export type AttemptResponse =
  | { outcome: 'receipt' | 'rejected'; operation: OperationStateView }
  | { outcome: 'attempt_expired' };

/**
 * Регистрация операции по попытке. Эмулятор отвечает только после того, как зарегистрировал
 * операцию или отказался её регистрировать: ответ уходит после фиксации транзакции (ADR-0018).
 * Сбои пульта, которые касаются попытки, срабатывают здесь (ADR-0010).
 */
@Injectable()
export class RegistrationService {
  private readonly logger = new Logger('Регистрация');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly rules: RulesService,
    private readonly faults: FaultsService,
    private readonly holds: AttemptHolds,
  ) {}

  /** Разобранная попытка: сначала сбои пульта, затем регистрация. */
  async receive(operationKey: string, attempt: AttemptRequest): Promise<AttemptResponse> {
    const receivedAt = new Date();
    const journal: Journal = { operationKey, attempt, receivedAt, faults: [] };
    // Обычно сбоев нет: одно чтение вместо попытки взять каждый.
    const active = await this.faults.activeKinds();

    // Сбой «ошибка формата»: попытка разобрана, но получает 400 и операцию не регистрирует.
    // Срабатывание и запись в журнал попыток — одной транзакцией; без сбоя её нет.
    const formatError =
      active.has('format_error') &&
      (await this.db.transaction().execute(async (trx) => {
        const fault = await this.faults.take('format_error', operationKey, trx);
        if (fault) {
          journal.faults.push('format_error');
          await trx
            .insertInto('received_attempts')
            .values(journalRow(journal, 'format_error'))
            .execute();
        }
        return fault !== null;
      }));
    if (formatError) {
      this.log(journal, 'format_error');
      throw ContractError.format('Запрос не разобран: на пульте эмулятора включена ошибка формата');
    }

    // Сбой «задержка попытки»: попытка ждёт, затем проверяется как обычно, в том числе её срок.
    const holdMs = await this.faults.takeDelayMs(active, 'attempt_delay', operationKey);
    if (holdMs !== null) {
      journal.faults.push('attempt_delay');
      if (!(await this.holds.hold(holdMs))) {
        throw new ConnectionDropped('эмулятор остановлен, пока попытка была задержана');
      }
    }

    const { response, responseLost } = await this.register(journal, active);
    if (responseLost) {
      throw new ConnectionDropped('на пульте эмулятора включена потеря ответа');
    }
    return response;
  }

  /**
   * Регистрация по порядку ADR-0018: известный ключ, срок действия, правила содержания.
   * `responseLost` — сработал сбой «потеря ответа»: исход зафиксирован, а ответа не будет.
   */
  private async register(
    journal: Journal,
    active: ReadonlySet<FaultKind>,
  ): Promise<{ response: AttemptResponse; responseLost: boolean }> {
    const { operationKey, attempt } = journal;
    const now = new Date();
    const expiresAt = new Date(attempt.expiresAt);

    const { response, outcome, responseLost } = await this.db.transaction().execute(async (trx) => {
      const responseLost =
        (await this.faults.takeIfActive(active, 'response_lost', operationKey, trx)) !== null;
      if (responseLost) journal.faults.push('response_lost');
      const answer = async (row: OperationRow, outcome: AttemptOutcome) => {
        await trx.insertInto('received_attempts').values(journalRow(journal, outcome)).execute();
        const response: AttemptResponse = {
          outcome: row.state === 'rejected' ? 'rejected' : 'receipt',
          operation: toOperationState(row),
        };
        return { response, outcome, responseLost };
      };
      const knownOperation = () =>
        trx
          .selectFrom('operations')
          .selectAll()
          .where('operation_key', '=', operationKey)
          .executeTakeFirst();

      // Повтор с известным ключом получает известное состояние раньше проверки срока: операция
      // уже зарегистрирована, срок новой попытки этого не меняет.
      const known = await knownOperation();
      if (known) {
        return answer(await this.executeAgainIfFaulty(trx, journal, known, active), 'known_state');
      }

      // Срок действия проверяется по часам эмулятора. Просроченная попытка операцию не регистрирует.
      if (expiresAt.getTime() <= now.getTime()) {
        await trx
          .insertInto('received_attempts')
          .values(journalRow(journal, 'attempt_expired'))
          .execute();
        const expired: AttemptResponse = { outcome: 'attempt_expired' };
        return { response: expired, outcome: 'attempt_expired' as const, responseLost };
      }

      const rules = await this.rules.read(trx);
      const rejection = checkPayout(
        {
          recipientCode: attempt.payout.recipient.code,
          amountKopecks: attempt.payout.amountKopecks,
        },
        rules,
      );
      const inserted = await trx
        .insertInto('operations')
        .values({
          operation_key: operationKey,
          recipient_code: attempt.payout.recipient.code,
          recipient_name: attempt.payout.recipient.name,
          amount_kopecks: attempt.payout.amountKopecks,
          purpose: attempt.payout.purpose,
          registered_at: now,
          state: rejection ? 'rejected' : 'accepted',
          execute_at: rejection
            ? null
            : new Date(now.getTime() + rules.executionDelaySeconds * 1_000),
          rejection_code: rejection?.code ?? null,
          rejection_message: rejection?.message ?? null,
          last_message_number: 1,
        })
        // Ключ операции регистрируется не более одного раза: одновременный повтор получает
        // известное состояние.
        .onConflict((oc) => oc.column('operation_key').doNothing())
        .returningAll()
        .executeTakeFirst();
      if (!inserted) return answer((await knownOperation())!, 'known_state');

      await enqueueMessages(trx, [{ message: messageAbout(inserted) }], now);
      return answer(inserted, rejection ? 'rejected' : 'registered');
    });
    this.log(journal, outcome);
    return { response, responseLost };
  }

  /**
   * Сбой «без защиты от повторов»: повтор попытки исполняет операцию заново, счётчик
   * исполнений растёт. Ответ и сообщения прежние: дефект исполнителя виден только сверке.
   * Заново исполняется только исполненная операция: счётчик — число фактических исполнений,
   * а принятая ещё не исполнена, отклонённая не исполняется вовсе. Сбой на них не срабатывает.
   */
  private async executeAgainIfFaulty(
    trx: Kysely<DB>,
    journal: Journal,
    known: OperationRow,
    active: ReadonlySet<FaultKind>,
  ): Promise<OperationRow> {
    if (known.state !== 'executed') return known;
    const fault = await this.faults.takeIfActive(
      active,
      'no_idempotency',
      known.operation_key,
      trx,
    );
    if (!fault) return known;
    journal.faults.push('no_idempotency');
    const row = await trx
      .updateTable('operations')
      .set((eb) => ({ execution_count: eb('execution_count', '+', 1) }))
      .where('operation_key', '=', known.operation_key)
      .returningAll()
      .executeTakeFirstOrThrow();
    this.logger.warn(
      { operationKey: row.operation_key, executionCount: row.execution_count },
      'Операция исполнена повторно: сбой «без защиты от повторов»',
    );
    return row;
  }

  private log(journal: Journal, outcome: AttemptOutcome): void {
    this.logger.log(
      {
        operationKey: journal.operationKey,
        attemptId: journal.attempt.attemptId,
        attemptNumber: journal.attempt.attemptNumber,
        outcome,
        ...(journal.faults.length > 0 && { faults: journal.faults }),
      },
      'Попытка получена',
    );
  }
}

/** Запись журнала полученных попыток: что пришло, когда и какие сбои на ней сработали. */
interface Journal {
  operationKey: string;
  attempt: AttemptRequest;
  receivedAt: Date;
  faults: FaultKind[];
}

function journalRow(
  { operationKey, attempt, receivedAt, faults }: Journal,
  outcome: AttemptOutcome,
) {
  return {
    operation_key: operationKey,
    attempt_id: attempt.attemptId,
    attempt_number: attempt.attemptNumber,
    expires_at: new Date(attempt.expiresAt),
    received_at: receivedAt,
    outcome,
    faults,
  };
}
