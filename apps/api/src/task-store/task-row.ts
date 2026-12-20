import type { Selectable, Updateable } from 'kysely';
import type { Tasks } from '../db/schema.generated.js';
import type { TaskRules } from '../rules/index.js';

/**
 * Столбец строки задания для каждого поля снимка ядра. Модуль читает строку (под блокировкой,
 * если меняет её), переводит в снимок `taskRulesFromRow`, отдаёт ядру, а `patch` решения
 * записывает через `taskRulesToRow`.
 */
const COLUMNS = {
  infoKind: 'info_kind',
  closed: 'closed',
  formatStopped: 'format_stopped',
  infoSeq: 'info_seq',
  infoSource: 'info_source',
  receiptAt: 'receipt_at',
  paymentDocument: 'payment_document',
  executedAt: 'executed_at',
  rejectionCode: 'rejection_code',
  rejectionText: 'rejection_text',
  closedAt: 'closed_at',
  closeReason: 'close_reason',
  everClosed: 'ever_closed',
  techStateSince: 'tech_state_since',
  deliveryStartedAt: 'delivery_started_at',
  nextActionAt: 'next_action_at',
  retryPauseSeconds: 'retry_pause_seconds',
  statusQueryIntervalSeconds: 'status_query_interval_seconds',
  failingSince: 'failing_since',
  lastAttemptExpiresAt: 'last_attempt_expires_at',
  pendingManualAttempt: 'pending_manual_attempt',
  notFoundFinalAt: 'not_found_final_at',
} as const satisfies Record<keyof TaskRules, keyof Tasks>;

type RulesColumn = (typeof COLUMNS)[keyof TaskRules];

/** Столбцы снимка ядра: `selectFrom('tasks').select(TASK_RULES_COLUMNS)`. */
export const TASK_RULES_COLUMNS = Object.values(COLUMNS) as RulesColumn[];

/** Часть строки задания, из которой собирается снимок ядра. */
export type TaskRulesRow = Pick<Selectable<Tasks>, RulesColumn>;

// Типы полей снимка и столбцов совпадают: иначе здесь ошибка компиляции с именем поля.
type RowValue<Field extends keyof TaskRules> = Selectable<Tasks>[(typeof COLUMNS)[Field]];
type Mismatch = {
  [Field in keyof TaskRules]: [TaskRules[Field]] extends [RowValue<Field>]
    ? [RowValue<Field>] extends [TaskRules[Field]]
      ? never
      : Field
    : Field;
}[keyof TaskRules];
const typesMatch: [Mismatch] extends [never] ? true : Mismatch = true;
void typesMatch;

/** Снимок задания для ядра правил из строки БД. */
export function taskRulesFromRow(row: TaskRulesRow): TaskRules {
  const rules: Partial<Record<keyof TaskRules, unknown>> = {};
  for (const [field, column] of Object.entries(COLUMNS) as Array<[keyof TaskRules, RulesColumn]>) {
    rules[field] = row[column];
  }
  return rules as TaskRules;
}

/** Поля снимка (целиком или `patch` решения ядра) как значения столбцов для `INSERT`/`UPDATE`. */
export function taskRulesToRow(rules: Partial<TaskRules>): Updateable<Tasks> {
  const row: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(rules) as Array<[keyof TaskRules, unknown]>) {
    row[COLUMNS[field]] = value;
  }
  return row;
}
