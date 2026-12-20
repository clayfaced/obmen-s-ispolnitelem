import type { Insertable } from 'kysely';
import type {
  Attempts,
  AuditLog,
  ExecutorInfo as ExecutorInfoTable,
  ExecutorMessages,
  QueueRecords,
  ReconciliationMismatches,
  ReconciliationRuns,
  StatusQueries,
  Tasks,
} from '../db/schema.generated.js';

/**
 * Операция эмулятора для его API импорта (ADR-0019). Тип описан здесь же: общего кода
 * с эмулятором у приложения нет (ADR-0018).
 */
export type EmulatorOperation = {
  operationKey: string;
  recipient: { code: string; name: string };
  amountKopecks: number;
  purpose: string;
  registeredAt: string;
  attempts: Array<{
    attemptId: string;
    attemptNumber: number;
    expiresAt: string;
    receivedAt: string;
    outcome: 'registered' | 'known_state' | 'rejected';
  }>;
} & (
  | ({ state: 'accepted'; executeAt: string | null } & ReportedRejection)
  | ({
      state: 'executed';
      result: { paymentDocumentNumber: string; executedAt: string };
      /** Сколько раз исполнитель исполнил операцию; без поля — один. */
      executionCount?: number;
    } & ReportedRejection)
  | { state: 'rejected'; rejection: { code: string; message: string } }
);

interface ReportedRejection {
  /**
   * Отказ, который исполнитель сообщил при регистрации, а операцию у себя не отклонил: она
   * принята или исполнена без сообщения. Приложение получило только отказ.
   */
  reportedRejection?: { code: string; message: string };
}

/** Первые идентификаторы строк: продолжают то, что уже есть в БД. */
export interface FirstIds {
  task: number;
  statusQuery: number;
  message: number;
  info: number;
  queueRecord: number;
  audit: number;
  reconciliationRun: number;
  reconciliationMismatch: number;
}

/** Строки всех таблиц приложения, которые заполняют демо-данные, с явными идентификаторами. */
export class DemoRows {
  readonly tasks: Insertable<Tasks>[] = [];
  readonly attempts: Insertable<Attempts>[] = [];
  readonly statusQueries: Insertable<StatusQueries>[] = [];
  readonly executorMessages: Insertable<ExecutorMessages>[] = [];
  readonly executorInfo: Insertable<ExecutorInfoTable>[] = [];
  readonly queueRecords: Insertable<QueueRecords>[] = [];
  readonly auditLog: Insertable<AuditLog>[] = [];
  readonly reconciliationRuns: Insertable<ReconciliationRuns>[] = [];
  readonly reconciliationMismatches: Insertable<ReconciliationMismatches>[] = [];
  readonly operations: EmulatorOperation[] = [];
  /**
   * Ключи операций, для которых на пульте эмулятора включается сбой недоступности до выключения:
   * задание остаётся в «Долго не доставляется». Импорт сбоев не несёт.
   */
  readonly unavailableKeys: string[] = [];

  private readonly next: FirstIds;

  constructor(first: FirstIds) {
    this.next = { ...first };
  }

  /** Следующий идентификатор строки этой таблицы. */
  id(table: Exclude<keyof FirstIds, 'task'>): string {
    const id = this.next[table];
    this.next[table] += 1;
    return String(id);
  }

  taskNumber(): number {
    const number = this.next.task;
    this.next.task += 1;
    return number;
  }
}
