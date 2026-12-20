import type { ColumnType, Generated } from 'kysely';

/**
 * Типы таблиц БД эмулятора для Kysely. Пишутся руками вместе с миграциями:
 * у эмулятора нет генератора типов, схема маленькая.
 */
export interface DB {
  operations: OperationsTable;
  received_attempts: ReceivedAttemptsTable;
  outgoing_messages: OutgoingMessagesTable;
  settings: SettingsTable;
  faults: FaultsTable;
}

export type OperationState = 'accepted' | 'executed' | 'rejected';
export type AttemptOutcome =
  'registered' | 'known_state' | 'rejected' | 'attempt_expired' | 'format_error';
export type MessageKind = 'receipt' | 'result' | 'rejection';

/** Сбои пульта (ADR-0010). */
export const FAULT_KINDS = [
  'unavailable',
  'response_lost',
  'duplicate_result',
  'result_delay',
  'attempt_delay',
  'garbled_message',
  'format_error',
  'contradictory_outcome',
  'no_idempotency',
] as const;
export type FaultKind = (typeof FAULT_KINDS)[number];

/** Сбои с задержкой: у них задержка обязательна, у остальных её нет (CHECK миграции 0003). */
export const DELAYED_FAULT_KINDS = ['result_delay', 'attempt_delay'] as const;
export type DelayedFaultKind = (typeof DELAYED_FAULT_KINDS)[number];

/** Сбои, сработавшие на попытке или сообщении. */
type FaultKinds = ColumnType<FaultKind[], FaultKind[] | undefined, FaultKind[]>;

/** `bigint` pg отдаёт строкой. */
type Int8 = ColumnType<string, number | string | bigint, number | string | bigint>;

export interface OperationsTable {
  operation_key: string;
  recipient_code: string;
  recipient_name: string;
  amount_kopecks: Int8;
  purpose: string;
  registered_at: Date;
  state: OperationState;
  execution_count: Generated<number>;
  execute_at: Date | null;
  payment_document_number: string | null;
  executed_at: Date | null;
  rejection_code: string | null;
  rejection_message: string | null;
  last_message_number: number;
}

export interface ReceivedAttemptsTable {
  id: Generated<Int8>;
  operation_key: string;
  attempt_id: string;
  attempt_number: number;
  expires_at: Date;
  received_at: Date;
  outcome: AttemptOutcome;
  faults: FaultKinds;
}

export interface OutgoingMessagesTable {
  id: Generated<Int8>;
  operation_key: string;
  message_number: number;
  kind: MessageKind;
  body: ColumnType<unknown, string, string>;
  created_at: Date;
  send_at: Date;
  send_count: Generated<number>;
  delivered_at: Date | null;
  last_error: string | null;
  faults: FaultKinds;
}

export interface SettingsTable {
  id: Generated<boolean>;
  execution_delay_seconds: number;
  amount_limit_kopecks: Int8;
  blocked_recipient_codes: string[];
  updated_at: Date;
}

export interface FaultsTable {
  id: Generated<number>;
  kind: FaultKind;
  /** Пусто — сбой для всех операций. */
  operation_key: string | null;
  /** Сколько срабатываний осталось. Пусто — до выключения. */
  remaining: number | null;
  delay_seconds: number | null;
  enabled_at: Date;
}
