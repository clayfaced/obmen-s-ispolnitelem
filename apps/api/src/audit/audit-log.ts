import type { Kysely } from 'kysely';
import type { AuditAction, AuditObject, DB, Json } from '../db/schema.generated.js';

/** Запись журнала действий (ADR-0014). */
export interface AuditEntry {
  at: Date;
  /** Автор; `null` — «Система». */
  actorId: number | null;
  action: AuditAction;
  object: AuditObject;
  taskNumber?: number | null;
  /** Версия карточки после действия. */
  taskVersion?: number | null;
  /** Сообщение исполнителя: обязательно у записи с объектом `executor_message`. */
  messageId?: string | null;
  /** Запись очереди: обязательна у записи с объектом `queue_record`. */
  queueRecordId?: string | null;
  /** Запуск сверки: обязателен у записи с объектом `reconciliation_run`; у сведений, которые применила сверка, — тоже. */
  reconciliationRunId?: string | null;
  /** Суть одной строкой для человека. У видов, которые видит инициатор, — строка хронологии. */
  summary: string;
  reason?: string | null;
  details?: Json | null;
}

/**
 * Добавляет запись в журнал действий. Вызывается в той же транзакции, что и само изменение:
 * изменение без записи и запись без изменения невозможны. Записи не меняются и не удаляются —
 * это обеспечивает триггер БД.
 */
export async function appendAudit(db: Kysely<DB>, entry: AuditEntry): Promise<void> {
  await db
    .insertInto('audit_log')
    .values({
      at: entry.at,
      actor_id: entry.actorId,
      action: entry.action,
      object: entry.object,
      task_number: entry.taskNumber ?? null,
      task_version: entry.taskVersion ?? null,
      message_id: entry.messageId ?? null,
      queue_record_id: entry.queueRecordId ?? null,
      reconciliation_run_id: entry.reconciliationRunId ?? null,
      summary: entry.summary,
      reason: entry.reason ?? null,
      details: entry.details ?? null,
    })
    .execute();
}
