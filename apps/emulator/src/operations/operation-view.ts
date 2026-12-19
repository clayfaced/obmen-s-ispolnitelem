import type { Selectable } from 'kysely';
import type { OperationState, OperationsTable } from '../db/schema.js';

export type OperationRow = Selectable<OperationsTable>;

/** Результат исполнения: номер платёжного документа и время исполнения. */
export interface ResultView {
  paymentDocumentNumber: string;
  executedAt: string;
}

/** Отказ по содержанию: код и текст причины. */
export interface RejectionView {
  code: string;
  message: string;
}

/**
 * Состояние операции по контракту: так эмулятор отвечает на запрос состояния и на попытку.
 * Номер последнего сообщения — номер сообщения, которое сообщает это состояние.
 */
export interface OperationStateView {
  operationKey: string;
  state: OperationState;
  lastMessageNumber: number;
  registeredAt: string;
  result: ResultView | null;
  rejection: RejectionView | null;
}

export function resultOf(row: OperationRow): ResultView | null {
  return row.state === 'executed' && row.payment_document_number !== null && row.executed_at
    ? {
        paymentDocumentNumber: row.payment_document_number,
        executedAt: row.executed_at.toISOString(),
      }
    : null;
}

export function rejectionOf(row: OperationRow): RejectionView | null {
  return row.state === 'rejected' && row.rejection_code !== null
    ? { code: row.rejection_code, message: row.rejection_message ?? '' }
    : null;
}

export function toOperationState(row: OperationRow): OperationStateView {
  return {
    operationKey: row.operation_key,
    state: row.state,
    lastMessageNumber: row.last_message_number,
    registeredAt: row.registered_at.toISOString(),
    result: resultOf(row),
    rejection: rejectionOf(row),
  };
}
