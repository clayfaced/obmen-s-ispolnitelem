import { Inject, Injectable } from '@nestjs/common';
import type {
  AuditActorFilter,
  AuditActorList,
  AuditList,
  AuditListQuery,
  RawJson,
} from '@obmen/contracts';
import { type ExpressionBuilder, sql } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB } from '../db/schema.generated.js';
import { pageOf } from '../tasks/task-list-query.js';
import { timelineText } from '../tasks/timeline-text.js';

type AuditTables = DB & { a: DB['audit_log'] };

/**
 * Журнал действий для оператора (ADR-0014): все записи по всем объектам, только для чтения,
 * новые первыми. Отвечает, например, на вопрос «что делали операторы, пока исполнитель был
 * недоступен» без перебора карточек.
 */
@Injectable()
export class AuditJournalService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Страница по фильтрам и число всех записей фильтра — одним снимком. */
  list(query: AuditListQuery): Promise<AuditList> {
    const page = pageOf(query);
    return this.db
      .transaction()
      .setIsolationLevel('repeatable read')
      .setAccessMode('read only')
      .execute(async (trx) => {
        const filtered = trx.selectFrom('audit_log as a').where((eb) => matchesFilters(eb, query));
        const rows = await filtered
          .leftJoin('users as u', 'u.id', 'a.actor_id')
          .select([
            'a.id',
            'a.at',
            'a.action',
            'a.object',
            'a.task_number',
            'a.task_version',
            'a.message_id',
            'a.queue_record_id',
            'a.reconciliation_run_id',
            'a.summary',
            'a.reason',
            'a.details',
            'u.id as actor_id',
            'u.display_name as actor_name',
            'u.role as actor_role',
          ])
          .orderBy('a.at', 'desc')
          .orderBy('a.id', 'desc')
          .limit(page.limit)
          .offset(page.offset)
          .execute();
        const { total } = await filtered
          .select((eb) => eb.fn.countAll<string>().as('total'))
          .executeTakeFirstOrThrow();

        return {
          items: rows.map((row) => ({
            id: row.id,
            at: row.at.toISOString(),
            actor:
              row.actor_id === null || row.actor_role === null
                ? null
                : { id: row.actor_id, name: row.actor_name ?? '', role: row.actor_role },
            kind: row.action,
            text: timelineText(row.summary, row.details),
            reason: row.reason,
            object: row.object,
            taskNumber: row.task_number,
            taskVersion: row.task_version,
            messageId: row.message_id,
            queueRecordId: row.queue_record_id,
            reconciliationRunId: row.reconciliation_run_id,
            details: row.details as RawJson | null,
          })),
          total: Number(total),
          page: query.page,
          size: query.size,
        };
      });
  }

  /** Все пользователи для фильтра по автору: операторы, затем инициаторы, по имени. */
  async actors(): Promise<AuditActorList> {
    const rows = await this.db
      .selectFrom('users')
      .select(['id', 'display_name', 'role'])
      .orderBy(sql`role = 'operator'`, 'desc')
      .orderBy('display_name')
      .orderBy('id')
      .execute();
    return { items: rows.map((row) => ({ id: row.id, name: row.display_name, role: row.role })) };
  }
}

/** Фильтры складываются через «и»; период — `from` включительно, `to` не включая. */
function matchesFilters(eb: ExpressionBuilder<AuditTables, 'a'>, query: AuditListQuery) {
  const { actor, kind, from, to } = query;
  return eb.and([
    ...(actor === undefined ? [] : [byActor(eb, actor)]),
    ...(kind === undefined || kind.length === 0 ? [] : [eb('a.action', 'in', kind)]),
    ...(from === undefined ? [] : [eb('a.at', '>=', new Date(from))]),
    ...(to === undefined ? [] : [eb('a.at', '<', new Date(to))]),
  ]);
}

/** Автор: Система — пустой автор; группа — все пользователи роли; иначе — один пользователь. */
function byActor(eb: ExpressionBuilder<AuditTables, 'a'>, actor: AuditActorFilter) {
  if (actor === 'system') return eb('a.actor_id', 'is', null);
  if (typeof actor === 'number') return eb('a.actor_id', '=', actor);
  const role = actor === 'operators' ? 'operator' : 'initiator';
  return eb(
    'a.actor_id',
    'in',
    eb.selectFrom('users').select('users.id').where('users.role', '=', role),
  );
}
