import type { Kysely, Updateable } from 'kysely';
import { appendAudit } from '../audit/audit-log.js';
import type { DB, Tasks } from '../db/schema.generated.js';
import type { Decision } from '../rules/index.js';
import { taskRulesToRow } from './task-row.js';
import { timelineDetails } from '../audit/timeline-text.js';

/** Задание, к которому применяется решение: прочитано в этой же транзакции под блокировкой. */
export interface LockedTask {
  number: number;
  operationKey: string;
  /** Версия карточки, прочитанная под блокировкой. */
  version: number;
}

/** Версия карточки после решения: меняется только вместе с тем, на чём оператор основывает решение. */
export function versionAfter(task: LockedTask, decision: Decision): number {
  return decision.versionChanged ? task.version + 1 : task.version;
}

/**
 * Записывает решение ядра правил в той же транзакции, где задание заблокировано (ADR-0023):
 * - изменившиеся поля задания и `extra` (например, аренду), а при смене версии — версию
 *   и время последнего изменения. Кто закрыл задание — `actorId` решения, которое поставило
 *   отметку о закрытии (ADR-0008); снятая отметка снимает и его;
 * - новые записи очереди;
 * - события хронологии инициатора — в журнал действий от имени `actorId` (`null` — «Система»):
 *   суть без времени в `summary`, строка с моментами времени — в `details.text`, причина
 *   закрытия — в `reason`; у сведений, которые применила сверка, — ссылка на её запуск.
 *
 * Возвращает версию карточки после решения.
 */
export async function writeDecision(
  db: Kysely<DB>,
  task: LockedTask,
  decision: Decision,
  options: {
    now: Date;
    actorId: number | null;
    extra?: Updateable<Tasks>;
    /** Запуск сверки, если решение — сведения, которые она применила. */
    reconciliationRunId?: string;
  },
): Promise<number> {
  const { now, actorId } = options;
  const version = versionAfter(task, decision);
  const set: Updateable<Tasks> = {
    ...taskRulesToRow(decision.patch),
    ...(decision.patch.closed === undefined
      ? {}
      : { closed_by: decision.patch.closed ? actorId : null }),
    ...options.extra,
    ...(decision.versionChanged ? { version, updated_at: now } : {}),
  };
  if (Object.keys(set).length > 0) {
    await db.updateTable('tasks').set(set).where('number', '=', task.number).execute();
  }

  if (decision.queueRecords.length > 0) {
    await db
      .insertInto('queue_records')
      .values(
        decision.queueRecords.map((record) => ({
          kind: record.kind,
          task_number: task.number,
          operation_key: task.operationKey,
          summary: record.summary,
          description: record.description,
          created_at: now,
        })),
      )
      .execute();
  }

  for (const event of decision.initiatorEvents) {
    await appendAudit(db, {
      at: now,
      actorId,
      action: event.kind,
      object: 'task',
      taskNumber: task.number,
      taskVersion: version,
      summary: event.summary,
      reason: event.reason ?? null,
      details: timelineDetails(event.text),
      reconciliationRunId: options.reconciliationRunId ?? null,
    });
  }
  return version;
}
