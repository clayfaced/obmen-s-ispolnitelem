import type { Kysely } from 'kysely';
import type { DB, MessageKind } from '../db/schema.js';
import { type OperationRow, rejectionOf, resultOf } from '../operations/operation-view.js';

/**
 * Сообщение исполнителя приложению (контракт, часть 2): ключ операции, номер сообщения
 * внутри операции, вид и содержание этого вида.
 */
export type ExecutorMessage = {
  operationKey: string;
  messageNumber: number;
} & (
  | { kind: 'receipt'; receipt: { registeredAt: string } }
  | { kind: 'result'; result: { paymentDocumentNumber: string; executedAt: string } }
  | { kind: 'rejection'; rejection: { code: string; message: string } }
);

/** Сообщение о текущем состоянии операции с её номером последнего сообщения. */
export function messageAbout(row: OperationRow): ExecutorMessage {
  const head = { operationKey: row.operation_key, messageNumber: row.last_message_number };
  const result = resultOf(row);
  if (result) return { ...head, kind: 'result', result };
  const rejection = rejectionOf(row);
  if (rejection) return { ...head, kind: 'rejection', rejection };
  return { ...head, kind: 'receipt', receipt: { registeredAt: row.registered_at.toISOString() } };
}

/** Ставит сообщения в очередь отправки: они уйдут в ближайший цикл отправки. */
export async function enqueueMessages(
  trx: Kysely<DB>,
  messages: readonly ExecutorMessage[],
  now: Date,
): Promise<void> {
  if (messages.length === 0) return;
  await trx
    .insertInto('outgoing_messages')
    .values(
      messages.map((message) => ({
        operation_key: message.operationKey,
        message_number: message.messageNumber,
        kind: message.kind satisfies MessageKind,
        body: JSON.stringify(message),
        created_at: now,
        send_at: now,
      })),
    )
    .execute();
}
