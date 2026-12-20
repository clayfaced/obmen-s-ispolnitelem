import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Kysely, Selectable } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB, FaultKind, FaultsTable } from '../db/schema.js';

export type FaultRow = Selectable<FaultsTable>;

/** Сбой, который включают на пульте. */
export interface FaultRequest {
  kind: FaultKind;
  /** Пусто — для всех операций. */
  operationKey: string | null;
  /** Сколько срабатываний. Пусто — до выключения. */
  count: number | null;
  /** Задержка — у задержки результата и задержки попытки. */
  delaySeconds: number | null;
}

/**
 * Сбои пульта (ADR-0010). Сбой действует для всех операций или для одного ключа операции,
 * на N срабатываний или до выключения. Хранятся в БД эмулятора: в неё пишет только он.
 */
@Injectable()
export class FaultsService {
  private readonly logger = new Logger('Сбои');

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Включает сбой. Сбой того же вида для той же области заменяется. */
  async enable(request: FaultRequest, now = new Date()): Promise<FaultRow> {
    const values = {
      remaining: request.count,
      delay_seconds: request.delaySeconds,
      enabled_at: now,
    };
    const row = await this.db
      .insertInto('faults')
      .values({ kind: request.kind, operation_key: request.operationKey, ...values })
      .onConflict((oc) => oc.constraint('faults_scope_key').doUpdateSet(values))
      .returningAll()
      .executeTakeFirstOrThrow();
    this.logger.log(faultFields(row), 'Сбой включён');
    return row;
  }

  /** Действующие сбои: сначала для всех операций, затем по ключам. */
  list(): Promise<FaultRow[]> {
    return this.db
      .selectFrom('faults')
      .selectAll()
      .orderBy((eb) => eb('operation_key', 'is not', null))
      .orderBy('kind')
      .orderBy('operation_key')
      .execute();
  }

  /** Выключает сбой. `false` — такого сбоя нет. */
  async disable(id: number): Promise<boolean> {
    const row = await this.db
      .deleteFrom('faults')
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirst();
    if (row) this.logger.log(faultFields(row), 'Сбой выключен');
    return row !== undefined;
  }

  async disableAll(): Promise<void> {
    const rows = await this.db.deleteFrom('faults').returningAll().execute();
    if (rows.length > 0) this.logger.log({ count: rows.length }, 'Все сбои выключены');
  }

  /**
   * Срабатывание сбоя этого вида для операции: сначала сбой для её ключа, затем для всех
   * операций. Уменьшает число оставшихся срабатываний, исчерпанный сбой удаляет.
   * `null` — сбой не действует. Без ключа действует только сбой для всех операций.
   *
   * В транзакции вызывающего, если она есть: тогда срабатывание и его последствия
   * фиксируются вместе.
   */
  async take(
    kind: FaultKind,
    operationKey: string | null,
    db: Kysely<DB> = this.db,
  ): Promise<FaultRow | null> {
    if (!db.isTransaction) {
      return db.transaction().execute((trx) => this.take(kind, operationKey, trx));
    }
    const fault = await db
      .selectFrom('faults')
      .selectAll()
      .where('kind', '=', kind)
      .where((eb) =>
        operationKey === null
          ? eb('operation_key', 'is', null)
          : eb.or([eb('operation_key', 'is', null), eb('operation_key', '=', operationKey)]),
      )
      .orderBy((eb) => eb('operation_key', 'is', null))
      .limit(1)
      .forUpdate()
      .executeTakeFirst();
    if (!fault) return null;
    if (fault.remaining === 1) {
      await db.deleteFrom('faults').where('id', '=', fault.id).execute();
    } else if (fault.remaining !== null) {
      await db
        .updateTable('faults')
        .set({ remaining: fault.remaining - 1 })
        .where('id', '=', fault.id)
        .execute();
    }
    this.logger.log(
      {
        ...faultFields(fault),
        operationKey,
        remaining: fault.remaining === null ? null : fault.remaining - 1,
      },
      'Сбой сработал',
    );
    return fault;
  }

  /** Виды сбоев, которые сейчас включены хоть для одной области. */
  async activeKinds(db: Kysely<DB> = this.db): Promise<Set<FaultKind>> {
    const rows = await db.selectFrom('faults').select('kind').distinct().execute();
    return new Set(rows.map((row) => row.kind));
  }
}

function faultFields(row: FaultRow) {
  return {
    faultId: row.id,
    kind: row.kind,
    scope: row.operation_key ?? 'all',
    remaining: row.remaining,
    delaySeconds: row.delay_seconds,
  };
}
