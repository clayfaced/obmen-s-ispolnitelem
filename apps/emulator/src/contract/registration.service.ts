import { Inject, Injectable, Logger } from '@nestjs/common';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { AttemptOutcome } from '../db/schema.js';
import { enqueueMessages, messageAbout } from '../messages/outgoing-messages.js';
import {
  type OperationRow,
  type OperationStateView,
  toOperationState,
} from '../operations/operation-view.js';
import { checkPayout } from '../operations/rules.js';
import { RulesService } from '../operations/rules.service.js';
import type { AttemptRequest } from './attempt-request.js';

/** Ответ на попытку (контракт, часть 1). */
export type AttemptResponse =
  | { outcome: 'receipt' | 'rejected'; operation: OperationStateView }
  | { outcome: 'attempt_expired' };

/**
 * Регистрация операции по попытке. Эмулятор отвечает только после того, как зарегистрировал
 * операцию или отказался её регистрировать: ответ уходит после фиксации транзакции (ADR-0018).
 */
@Injectable()
export class RegistrationService {
  private readonly logger = new Logger('Регистрация');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly rules: RulesService,
  ) {}

  async register(
    operationKey: string,
    attempt: AttemptRequest,
    now = new Date(),
  ): Promise<AttemptResponse> {
    const journal = { operationKey, attempt, now };
    const expiresAt = new Date(attempt.expiresAt);

    const { response, outcome } = await this.db.transaction().execute(async (trx) => {
      const answer = async (row: OperationRow, outcome: AttemptOutcome) => {
        await trx.insertInto('received_attempts').values(journalRow(journal, outcome)).execute();
        const response: AttemptResponse = {
          outcome: row.state === 'rejected' ? 'rejected' : 'receipt',
          operation: toOperationState(row),
        };
        return { response, outcome };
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
      if (known) return answer(known, 'known_state');

      // Срок действия проверяется по часам эмулятора. Просроченная попытка операцию не регистрирует.
      if (expiresAt.getTime() <= now.getTime()) {
        await trx
          .insertInto('received_attempts')
          .values(journalRow(journal, 'attempt_expired'))
          .execute();
        const expired: AttemptResponse = { outcome: 'attempt_expired' };
        return { response: expired, outcome: 'attempt_expired' as const };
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

      await enqueueMessages(trx, [messageAbout(inserted)], now);
      return answer(inserted, rejection ? 'rejected' : 'registered');
    });
    this.log(journal, outcome);
    return response;
  }

  private log(journal: Journal, outcome: AttemptOutcome): void {
    this.logger.log(
      {
        operationKey: journal.operationKey,
        attemptId: journal.attempt.attemptId,
        attemptNumber: journal.attempt.attemptNumber,
        outcome,
      },
      'Попытка получена',
    );
  }
}

interface Journal {
  operationKey: string;
  attempt: AttemptRequest;
  now: Date;
}

function journalRow({ operationKey, attempt, now }: Journal, outcome: AttemptOutcome) {
  return {
    operation_key: operationKey,
    attempt_id: attempt.attemptId,
    attempt_number: attempt.attemptNumber,
    expires_at: new Date(attempt.expiresAt),
    received_at: now,
    outcome,
  };
}
