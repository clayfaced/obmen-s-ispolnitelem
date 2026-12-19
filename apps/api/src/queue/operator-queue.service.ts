import { Inject, Injectable } from '@nestjs/common';
import {
  type OperatorCounters,
  type OperatorQueue,
  QUEUE_GROUP_LIMIT,
  type QueueItem,
  type QueueReason,
} from '@obmen/contracts';
import { type ExpressionBuilder, sql, type Transaction } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB } from '../db/schema.generated.js';
import {
  QUEUE_REASON_LABELS,
  QUEUE_REASONS,
  type QueueReason as RulesQueueReason,
  STATE_REASONS,
  type StateReason,
  STATUS_LABELS,
  TECH_STATE_LABELS,
  type RuleThresholds,
  type TechState,
} from '../rules/index.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';

// Причины ядра и контрактов — одни и те же значения: иначе ошибка компиляции.
type SameValues<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const reasonsMatch: SameValues<RulesQueueReason, QueueReason> = true;
void reasonsMatch;

/** Техническое состояние, в котором задание попадает в причину (ADR-0016). */
const TECH_STATE_OF_REASON: Record<StateReason, TechState> = {
  slow_delivery: 'awaiting_attempt',
  no_result: 'awaiting_result',
  format_error: 'stopped_format_error',
};

const REASON_OF_TECH_STATE = new Map(
  Object.entries(TECH_STATE_OF_REASON).map(([reason, state]) => [state, reason as StateReason]),
);

/** Сколько секунд задание держится в техническом состоянии, прежде чем попасть в причину. */
function thresholdSeconds(reason: StateReason, thresholds: RuleThresholds): number {
  switch (reason) {
    case 'slow_delivery':
      return thresholds.slowDeliveryAfterSeconds;
    case 'no_result':
      return thresholds.noResultAfterSeconds;
    case 'format_error':
      return 0;
  }
}

const addSeconds = (date: Date, seconds: number) => new Date(date.getTime() + seconds * 1000);

type Trx = Transaction<DB>;
type TasksScope = ExpressionBuilder<DB & { t: DB['tasks'] }, 't'>;

/**
 * Очередь оператора (ADR-0016, ADR-0021): шесть групп по причинам, внутри старые первыми.
 *
 * - «Долго не доставляется», «Нет результата», «Ошибка формата» не хранятся: это условие
 *   в запросе по техническому состоянию, моменту его начала и порогам профиля, то же, что
 *   `stateReasons` ядра. Граница включительно. Условие обслуживает индекс
 *   (техническое состояние, момент начала).
 * - «Противоречивые сведения», «Сведения после закрытия», «Расхождение по сверке» — неразобранные
 *   записи очереди. Элемент группы — задание (или ключ операции у расхождения без задания)
 *   со всеми его неразобранными записями этой причины.
 */
@Injectable()
export class OperatorQueueService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  async queue(now = new Date()): Promise<OperatorQueue> {
    // Один снимок: задание, которое сейчас переходит из причины в причину, не теряется между группами.
    const groups = await this.snapshot(async (trx) => {
      const [stateGroups, recordGroups] = [
        await this.stateReasonGroups(trx, now),
        await this.recordGroups(trx),
      ];
      return new Map([...stateGroups, ...recordGroups]);
    });

    return {
      groups: QUEUE_REASONS.map((reason) => {
        const items = groups.get(reason) ?? { total: 0, items: [] };
        return { reason, label: QUEUE_REASON_LABELS[reason], ...items };
      }),
    };
  }

  async counters(now = new Date()): Promise<OperatorCounters> {
    return this.snapshot(async (trx) => {
      const stateCounts = await trx
        .selectFrom('tasks as t')
        .where((eb) => this.inStateReason(eb, now))
        .select(['t.tech_state', (eb) => eb.fn.countAll<string>().as('count')])
        .groupBy('t.tech_state')
        .execute();
      const recordCounts = await trx
        .selectFrom('queue_records')
        .where('resolved_at', 'is', null)
        .select([
          'kind',
          sql<string>`count(DISTINCT coalesce(task_number::text, operation_key::text))`.as('count'),
        ])
        .groupBy('kind')
        .execute();
      const queue = await trx
        .selectFrom(
          trx
            .selectFrom('tasks as t')
            .where((eb) => this.inStateReason(eb, now))
            .select(sql<string>`t.number::text`.as('entry'))
            .union(
              trx
                .selectFrom('queue_records')
                .where('resolved_at', 'is', null)
                .select(sql<string>`coalesce(task_number::text, operation_key::text)`.as('entry')),
            )
            .as('entries'),
        )
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .executeTakeFirstOrThrow();
      const unparsed = await trx
        .selectFrom('executor_messages')
        .where('parse_result', '<>', 'parsed')
        .where('resolved_at', 'is', null)
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .executeTakeFirstOrThrow();

      const byReason = Object.fromEntries(QUEUE_REASONS.map((reason) => [reason, 0])) as Record<
        QueueReason,
        number
      >;
      for (const row of stateCounts) {
        const reason = REASON_OF_TECH_STATE.get(row.tech_state);
        if (reason !== undefined) byReason[reason] = Number(row.count);
      }
      for (const row of recordCounts) byReason[row.kind] = Number(row.count);

      return {
        queue: Number(queue.count),
        byReason,
        unparsedMessages: Number(unparsed.count),
      };
    });
  }

  private snapshot<T>(read: (trx: Trx) => Promise<T>): Promise<T> {
    return this.db
      .transaction()
      .setIsolationLevel('repeatable read')
      .setAccessMode('read only')
      .execute(read);
  }

  /** Задание в одной из причин, которые вычисляются из технического состояния и порогов. */
  private inStateReason(eb: TasksScope, now: Date) {
    const { thresholds } = this.settings;
    return eb.or(
      STATE_REASONS.map((reason) => {
        const inState = eb('t.tech_state', '=', TECH_STATE_OF_REASON[reason]);
        const seconds = thresholdSeconds(reason, thresholds);
        return seconds === 0
          ? inState
          : eb.and([inState, eb('t.tech_state_since', '<=', addSeconds(now, -seconds))]);
      }),
    );
  }

  private async stateReasonGroups(trx: Trx, now: Date) {
    const ranked = trx
      .selectFrom('tasks as t')
      .innerJoin('recipients as r', 'r.id', 't.recipient_id')
      .where((eb) => this.inStateReason(eb, now))
      .select((eb) => [
        't.number',
        't.operation_key',
        't.amount_kopecks',
        't.status',
        't.tech_state',
        't.tech_state_since',
        'r.id as recipient_id',
        'r.code as recipient_code',
        'r.name as recipient_name',
        // У задания одно техническое состояние, поэтому из этих причин оно не больше чем в одной.
        eb.fn
          .countAll<string>()
          .over((ob) => ob.partitionBy('t.tech_state'))
          .as('group_total'),
        eb.fn
          .agg<number>('row_number')
          .over((ob) =>
            ob.partitionBy('t.tech_state').orderBy('t.tech_state_since').orderBy('t.number'),
          )
          .as('position'),
      ]);
    const rows = await trx
      .selectFrom(ranked.as('q'))
      .selectAll()
      .where('q.position', '<=', QUEUE_GROUP_LIMIT)
      .orderBy('q.tech_state_since')
      .orderBy('q.number')
      .execute();

    const groups = new Map<QueueReason, { total: number; items: QueueItem[] }>();
    for (const row of rows) {
      const reason = REASON_OF_TECH_STATE.get(row.tech_state);
      if (reason === undefined) continue;
      const group = groups.get(reason) ?? { total: Number(row.group_total), items: [] };
      groups.set(reason, group);
      group.items.push({
        since: addSeconds(
          row.tech_state_since,
          thresholdSeconds(reason, this.settings.thresholds),
        ).toISOString(),
        operationKey: row.operation_key,
        task: {
          number: row.number,
          recipient: { id: row.recipient_id, code: row.recipient_code, name: row.recipient_name },
          amountKopecks: Number(row.amount_kopecks),
          status: row.status,
          statusLabel: STATUS_LABELS[row.status],
          techState: row.tech_state,
          techStateLabel: TECH_STATE_LABELS[row.tech_state],
          techStateSince: row.tech_state_since.toISOString(),
        },
        records: [],
      });
    }
    return groups;
  }

  private async recordGroups(trx: Trx) {
    const rows = await trx
      .selectFrom('queue_records as q')
      .leftJoin('tasks as t', 't.number', 'q.task_number')
      .leftJoin('recipients as r', 'r.id', 't.recipient_id')
      .where('q.resolved_at', 'is', null)
      .select([
        'q.id',
        'q.kind',
        'q.operation_key',
        'q.critical',
        'q.description',
        'q.created_at',
        't.number',
        't.amount_kopecks',
        't.status',
        't.tech_state',
        't.tech_state_since',
        'r.id as recipient_id',
        'r.code as recipient_code',
        'r.name as recipient_name',
      ])
      .orderBy('q.created_at')
      .orderBy('q.id')
      .execute();

    // Записи идут старые первыми, поэтому и элементы складываются старые первыми.
    const items = new Map<string, { kind: QueueReason; item: QueueItem }>();
    for (const row of rows) {
      const key = `${row.kind}:${row.number ?? row.operation_key}`;
      const entry = items.get(key) ?? {
        kind: row.kind,
        item: {
          since: row.created_at.toISOString(),
          operationKey: row.operation_key,
          task:
            row.number === null ||
            row.amount_kopecks === null ||
            row.status === null ||
            row.tech_state === null ||
            row.tech_state_since === null ||
            row.recipient_id === null
              ? null
              : {
                  number: row.number,
                  recipient: {
                    id: row.recipient_id,
                    code: row.recipient_code ?? '',
                    name: row.recipient_name ?? '',
                  },
                  amountKopecks: Number(row.amount_kopecks),
                  status: row.status,
                  statusLabel: STATUS_LABELS[row.status],
                  techState: row.tech_state,
                  techStateLabel: TECH_STATE_LABELS[row.tech_state],
                  techStateSince: row.tech_state_since.toISOString(),
                },
          records: [],
        },
      };
      items.set(key, entry);
      entry.item.records.push({
        id: row.id,
        kind: row.kind,
        kindLabel: QUEUE_REASON_LABELS[row.kind],
        critical: row.critical,
        description: row.description,
        createdAt: row.created_at.toISOString(),
      });
    }

    const groups = new Map<QueueReason, { total: number; items: QueueItem[] }>();
    for (const { kind, item } of items.values()) {
      const group = groups.get(kind) ?? { total: 0, items: [] };
      groups.set(kind, group);
      group.total += 1;
      if (group.items.length < QUEUE_GROUP_LIMIT) group.items.push(item);
    }
    return groups;
  }
}
