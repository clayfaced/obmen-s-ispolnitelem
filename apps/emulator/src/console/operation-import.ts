import { type Kysely, sql } from 'kysely';
import { z } from 'zod';
import type { DB, OperationsTable } from '../db/schema.js';
import { messagesSoFar, outgoingRow } from '../messages/outgoing-messages.js';
import type { OperationRow } from '../operations/operation-view.js';

/** Сколько операций принимает один запрос импорта. */
export const IMPORT_LIMIT = 1_000;

const isoTime = z.iso.datetime({ offset: true });

/** Попытка, которую исполнитель уже получил по этой операции, — для журнала попыток. */
const ImportedAttempt = z.object({
  attemptId: z.uuid(),
  attemptNumber: z.int().min(1),
  expiresAt: isoTime,
  receivedAt: isoTime,
  outcome: z.enum(['registered', 'known_state', 'rejected', 'attempt_expired']),
});

const common = {
  operationKey: z.uuid(),
  recipient: z.object({
    code: z.string().trim().min(1).max(100),
    name: z.string().trim().min(1).max(500),
  }),
  amountKopecks: z.int().min(1),
  purpose: z.string().trim().min(1).max(210),
  registeredAt: isoTime,
  attempts: z.array(ImportedAttempt).max(100),
};

/** Счётчик исполнений есть только у исполненной операции. */
const noExecutionCount = z
  .undefined({ error: 'Счётчик исполнений бывает только у исполненной операции' })
  .optional();

const Rejection = z.object({ code: z.string().trim().min(1), message: z.string().trim().min(1) });

/**
 * Дефект исполнителя: при регистрации он сообщил этот отказ (сообщение № 1), а операцию у себя
 * не отклонил — она принята или уже исполнена, не сообщив. Приложение получило только отказ.
 */
const reportedRejection = Rejection.optional();

/**
 * Операция с её состоянием. Содержание и состояние согласованы: у исполненной есть результат
 * и счётчик исполнений (по умолчанию 1; больше — исполнитель исполнил её повторно), у отклонённой —
 * отказ, у принятой — только срок исполнения или его отсутствие.
 */
const ImportedOperation = z.discriminatedUnion('state', [
  z.object({
    ...common,
    state: z.literal('accepted'),
    /** Срок исполнения. `null` — исполнение не запланировано: результата не будет. */
    executeAt: isoTime.nullable(),
    executionCount: noExecutionCount,
    reportedRejection,
  }),
  z.object({
    ...common,
    state: z.literal('executed'),
    result: z.object({ paymentDocumentNumber: z.string().trim().min(1), executedAt: isoTime }),
    executionCount: z.int().min(1).default(1),
    reportedRejection,
  }),
  z.object({
    ...common,
    state: z.literal('rejected'),
    rejection: Rejection,
    executionCount: noExecutionCount,
  }),
]);
type ImportedOperation = z.infer<typeof ImportedOperation>;

export const ImportRequest = z.object({
  operations: z.array(ImportedOperation).min(1).max(IMPORT_LIMIT),
});
export type ImportRequest = z.infer<typeof ImportRequest>;

export interface ImportResult {
  /** Новые операции. */
  imported: number;
  /** Операции, ключ которых эмулятор уже знает: они не меняются. */
  skipped: number;
}

/**
 * Импорт операций для демо-данных (ADR-0019): приложение передаёт свои задания, а в БД эмулятора
 * пишет сам эмулятор. Импорт идемпотентен по ключу операции: известный ключ пропускается целиком.
 *
 * Сообщения импортированной операции считаются уже доставленными: квитанция — в момент
 * регистрации, итог — в момент исполнения или отказа. Принятая или исполненная после сообщённого
 * отказа доставила только отказ. Принятая операция со сроком исполнения
 * исполнится в срок, как зарегистрированная попыткой; без срока — не исполнится никогда.
 */
export async function importOperations(
  db: Kysely<DB>,
  operations: readonly ImportedOperation[],
): Promise<ImportResult> {
  return db.transaction().execute(async (trx) => {
    const inserted = await trx
      .insertInto('operations')
      .values(operations.map(operationRow))
      .onConflict((oc) => oc.column('operation_key').doNothing())
      .returningAll()
      .execute();
    const fresh = new Map(inserted.map((row) => [row.operation_key, row]));
    const imported = operations.filter((operation) => fresh.has(operation.operationKey));

    const attempts = imported.flatMap((operation) =>
      operation.attempts.map((attempt) => ({
        operation_key: operation.operationKey,
        attempt_id: attempt.attemptId,
        attempt_number: attempt.attemptNumber,
        expires_at: new Date(attempt.expiresAt),
        received_at: new Date(attempt.receivedAt),
        outcome: attempt.outcome,
      })),
    );
    if (attempts.length > 0) await trx.insertInto('received_attempts').values(attempts).execute();

    const messages = imported.flatMap((operation) =>
      deliveredMessages(operation, fresh.get(operation.operationKey)!),
    );
    if (messages.length > 0) await trx.insertInto('outgoing_messages').values(messages).execute();

    // Номера платёжных документов новых исполнений продолжают импортированные.
    await sql`
      SELECT setval(
        'payment_document_number_seq',
        greatest(
          (SELECT last_value FROM payment_document_number_seq),
          (SELECT max(payment_document_number::bigint) FROM operations
            WHERE payment_document_number ~ '^[0-9]{1,18}$')
        )
      )
    `.execute(trx);

    return { imported: imported.length, skipped: operations.length - imported.length };
  });
}

function operationRow(operation: ImportedOperation): OperationRowValues {
  const base = {
    operation_key: operation.operationKey,
    recipient_code: operation.recipient.code,
    recipient_name: operation.recipient.name,
    amount_kopecks: operation.amountKopecks,
    purpose: operation.purpose,
    registered_at: new Date(operation.registeredAt),
    state: operation.state,
    execution_count: 0,
    execute_at: null,
    payment_document_number: null,
    executed_at: null,
    rejection_code: null,
    rejection_message: null,
    last_message_number: 1,
  } satisfies OperationRowValues;
  switch (operation.state) {
    case 'accepted':
      return {
        ...base,
        execute_at: operation.executeAt === null ? null : new Date(operation.executeAt),
      };
    case 'executed':
      return {
        ...base,
        execution_count: operation.executionCount,
        payment_document_number: operation.result.paymentDocumentNumber,
        executed_at: new Date(operation.result.executedAt),
        last_message_number: 2,
      };
    case 'rejected':
      return {
        ...base,
        rejection_code: operation.rejection.code,
        rejection_message: operation.rejection.message,
      };
  }
}

type OperationRowValues = {
  [Column in keyof OperationsTable]: Column extends 'amount_kopecks'
    ? number
    : Column extends 'execution_count'
      ? number
      : OperationsTable[Column];
};

/** Сообщения, которые исполнитель уже отправил и приложение получило: доставлены с первой отправки. */
function deliveredMessages(operation: ImportedOperation, row: OperationRow) {
  const reported = operation.state === 'rejected' ? undefined : operation.reportedRejection;
  const sent =
    reported !== undefined
      ? [
          {
            message: {
              operationKey: row.operation_key,
              messageNumber: 1,
              kind: 'rejection' as const,
              rejection: reported,
            },
            at: row.registered_at,
          },
        ]
      : messagesSoFar(row);
  return sent.map(({ message, at }) => ({
    ...outgoingRow(message, at),
    send_count: 1,
    delivered_at: at,
  }));
}
