import { sql } from 'kysely';
import { z } from 'zod';
import type { Database } from '../db/database.js';
import { type OperationStateView, toOperationState } from '../operations/operation-view.js';
import { describeIssues, OperationKey } from './attempt-request.js';
import { ContractError } from './contract-error.js';

/** Сколько операций на странице без параметра `limit` и сколько можно запросить. */
export const DEFAULT_LIST_LIMIT = 100;
export const MAX_LIST_LIMIT = 1_000;

const isoTime = z.iso.datetime({ offset: true });

/** Параметры списка: период регистрации (`registeredFrom` включительно, `registeredTo` нет). */
const OperationListQuery = z
  .object({
    registeredFrom: isoTime,
    registeredTo: isoTime,
    cursor: z.string().optional(),
    limit: z.coerce.number().int().min(1).max(MAX_LIST_LIMIT).default(DEFAULT_LIST_LIMIT),
  })
  .refine((query) => Date.parse(query.registeredFrom) < Date.parse(query.registeredTo), {
    message: 'конец периода должен быть позже начала',
    path: ['registeredTo'],
  });

/** Место в списке: время регистрации и ключ последней отданной операции. */
interface Position {
  registeredAt: Date;
  operationKey: string;
}

/** Операция в списке: состояние по контракту и счётчик исполнений (ADR-0010, ADR-0018). */
export interface ListedOperation extends OperationStateView {
  executionCount: number;
}

export interface OperationPage {
  items: ListedOperation[];
  /** Курсор следующей страницы; `null` — страница последняя. */
  nextCursor: string | null;
}

/**
 * Список операций за период для сверки (контракт, часть 4): по времени регистрации, затем по
 * ключу. Курсор — место последней отданной операции, поэтому страницы не теряют и не повторяют
 * операции, даже если между запросами регистрируются новые.
 */
export async function listOperations(db: Database, rawQuery: unknown): Promise<OperationPage> {
  const parsed = OperationListQuery.safeParse(rawQuery);
  if (!parsed.success) {
    throw ContractError.format(`Запрос не разобран: ${describeIssues(parsed.error)}`);
  }
  const query = parsed.data;
  const after = query.cursor === undefined ? null : decodeCursor(query.cursor);

  let select = db
    .selectFrom('operations')
    .selectAll()
    .where('registered_at', '>=', new Date(query.registeredFrom))
    .where('registered_at', '<', new Date(query.registeredTo));
  if (after !== null) {
    select = select.where(
      sql<boolean>`(registered_at, operation_key) > (${after.registeredAt}, ${after.operationKey}::uuid)`,
    );
  }
  // Одна строка сверх страницы говорит, есть ли следующая.
  const rows = await select
    .orderBy('registered_at')
    .orderBy('operation_key')
    .limit(query.limit + 1)
    .execute();

  const items = rows.slice(0, query.limit);
  const last = items.at(-1);
  return {
    items: items.map((row) => ({ ...toOperationState(row), executionCount: row.execution_count })),
    nextCursor:
      rows.length > query.limit && last
        ? encodeCursor({ registeredAt: last.registered_at, operationKey: last.operation_key })
        : null,
  };
}

function encodeCursor(position: Position): string {
  return Buffer.from(`${position.registeredAt.toISOString()}|${position.operationKey}`).toString(
    'base64url',
  );
}

function decodeCursor(cursor: string): Position {
  const [time = '', key = ''] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
  const registeredAt = isoTime.safeParse(time);
  const operationKey = OperationKey.safeParse(key);
  if (!registeredAt.success || !operationKey.success) {
    throw ContractError.format('Запрос не разобран: курсор не из этого списка');
  }
  return { registeredAt: new Date(registeredAt.data), operationKey: operationKey.data };
}
