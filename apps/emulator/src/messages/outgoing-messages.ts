import type { Kysely } from 'kysely';
import type { DB, FaultKind, MessageKind } from '../db/schema.js';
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

/** Квитанция о регистрации — сообщение № 1 принятой операции. */
function receiptAbout(row: OperationRow): ExecutorMessage {
  return {
    operationKey: row.operation_key,
    messageNumber: 1,
    kind: 'receipt',
    receipt: { registeredAt: row.registered_at.toISOString() },
  };
}

/**
 * Все сообщения, которые операция уже породила: квитанция, если операцию не отклонили при
 * регистрации, и итог. Время каждого — момент, о котором оно сообщает.
 */
export function messagesSoFar(row: OperationRow): Array<{ message: ExecutorMessage; at: Date }> {
  const latest = messageAbout(row);
  const at = latest.kind === 'result' && row.executed_at ? row.executed_at : row.registered_at;
  return [
    ...(latest.kind === 'result' ? [{ message: receiptAbout(row), at: row.registered_at }] : []),
    { message: latest, at },
  ];
}

/** Сообщение в очереди отправки и сбои пульта, которые его породили. */
export interface OutgoingMessage {
  message: ExecutorMessage;
  faults?: FaultKind[];
}

/** Строка исходящего сообщения: уйдёт в ближайший цикл отправки после `sendAt`. */
export function outgoingRow(message: ExecutorMessage, sendAt: Date, faults: FaultKind[] = []) {
  return {
    operation_key: message.operationKey,
    message_number: message.messageNumber,
    kind: message.kind satisfies MessageKind,
    body: JSON.stringify(message),
    created_at: sendAt,
    send_at: sendAt,
    faults,
  };
}

/** Ставит сообщения в очередь отправки: они уйдут в ближайший цикл отправки. */
export async function enqueueMessages(
  trx: Kysely<DB>,
  messages: readonly OutgoingMessage[],
  now: Date,
): Promise<void> {
  if (messages.length === 0) return;
  await trx
    .insertInto('outgoing_messages')
    .values(messages.map(({ message, faults }) => outgoingRow(message, now, faults)))
    .execute();
}
