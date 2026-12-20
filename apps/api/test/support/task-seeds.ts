import { randomUUID } from 'node:crypto';
import type { TaskStatus } from '@obmen/contracts';
import type { Database } from '../../src/db/database.js';
import { createTask, type TaskRules, type TechState } from '../../src/rules/index.js';
import { taskRulesToRow } from '../../src/task-store/task-row.js';

/** Техническое состояние, которое даёт статус по умолчанию. */
const TECH_STATE_OF_STATUS: Record<TaskStatus, TechState> = {
  sending: 'awaiting_attempt',
  accepted: 'awaiting_result',
  done: 'result_received',
  rejected: 'rejection_received',
  closed: 'closed_without_receipt',
};

/** Поля правил, которые дают нужное техническое состояние (а с ним и статус). */
export function rulesFor(state: TaskStatus | TechState, at: Date): TaskRules {
  const techState =
    state in TECH_STATE_OF_STATUS ? TECH_STATE_OF_STATUS[state as TaskStatus] : state;
  const rules = createTask(at);
  const receipt = {
    infoKind: 'receipt',
    infoSeq: 1,
    infoSource: 'message',
    receiptAt: at,
  } as const;
  switch (techState as TechState) {
    case 'awaiting_attempt':
      return rules;
    case 'stopped_format_error':
      return { ...rules, formatStopped: true, nextActionAt: null };
    case 'awaiting_result':
      return { ...rules, ...receipt };
    case 'result_received':
      return {
        ...rules,
        ...receipt,
        infoKind: 'result',
        infoSeq: 2,
        paymentDocument: 'ПД-1',
        executedAt: at,
        nextActionAt: null,
      };
    case 'rejection_received':
      return {
        ...rules,
        infoKind: 'rejection',
        infoSeq: 1,
        infoSource: 'message',
        rejectionCode: 'amount_over_limit',
        rejectionText: 'Сумма больше лимита',
        nextActionAt: null,
      };
    case 'closed_without_receipt':
      return {
        ...rules,
        closed: true,
        closedAt: at,
        closeReason: 'Подтверждено по телефону',
        everClosed: true,
      };
    case 'closed_with_receipt':
      return {
        ...rules,
        ...receipt,
        closed: true,
        closedAt: at,
        closeReason: 'Подтверждено по телефону',
        everClosed: true,
      };
  }
}

/** Задание с нужным состоянием, суммой и временем, вставленное прямо в БД. */
export interface TaskSeed {
  /** Логин инициатора. */
  initiator: string;
  recipientCode: string;
  amountKopecks: number;
  /** Статус (с техническим состоянием по умолчанию) или техническое состояние. */
  state: TaskStatus | TechState;
  createdAt: string;
  updatedAt: string;
  replaces?: number;
  /** Поля правил поверх состояния, например `everClosed` у возобновлённого задания. */
  rules?: Partial<TaskRules>;
  /** Логин оператора, который закрыл задание. */
  closedBy?: string;
}

/**
 * Вставляет задание прямо в БД, в обход создания и фонового процесса: так набор заданий
 * получает нужные состояния и время. Фоновый процесс рядом не запускать: он возьмёт эти задания.
 */
export async function insertTask(db: Database, seed: TaskSeed): Promise<number> {
  const user = await db
    .selectFrom('users')
    .select('id')
    .where('login', '=', seed.initiator)
    .executeTakeFirstOrThrow();
  const recipient = await db
    .selectFrom('recipients')
    .select('id')
    .where('code', '=', seed.recipientCode)
    .executeTakeFirstOrThrow();
  const closer =
    seed.closedBy === undefined
      ? undefined
      : await db
          .selectFrom('users')
          .select('id')
          .where('login', '=', seed.closedBy)
          .executeTakeFirstOrThrow();
  const at = new Date(seed.updatedAt);
  const rules = { ...rulesFor(seed.state, at), ...seed.rules };
  const row = await db
    .insertInto('tasks')
    .values({
      operation_key: randomUUID(),
      initiator_id: user.id,
      recipient_id: recipient.id,
      amount_kopecks: String(seed.amountKopecks),
      purpose: 'Оплата по договору',
      submission_key: randomUUID(),
      replaces_number: seed.replaces ?? null,
      closed_by: closer?.id ?? null,
      created_at: new Date(seed.createdAt),
      updated_at: at,
      ...taskRulesToRow(rules),
    })
    .returning('number')
    .executeTakeFirstOrThrow();
  return row.number;
}
