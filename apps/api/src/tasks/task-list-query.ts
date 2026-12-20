import { type InitiatorTaskSortField, parseSort, type SortParam } from '@obmen/contracts';
import type { ExpressionBuilder } from 'kysely';
import type { DB } from '../db/schema.generated.js';

/** Поля сортировки у «Моих заданий» и «Всех заданий» одни и те же. */
type TaskSortField = InitiatorTaskSortField;

/** Столбец сортировки для каждого поля. Статус — enum: порядок значений задаёт порядок строк. */
const SORT_COLUMNS = {
  number: 't.number',
  updatedAt: 't.updated_at',
  amount: 't.amount_kopecks',
  status: 't.status',
} as const satisfies Record<TaskSortField, string>;

type OrderColumn = (typeof SORT_COLUMNS)[TaskSortField];
type Direction = 'asc' | 'desc';

/**
 * Порядок строк списка заданий — «Моих заданий» и «Всех заданий». Равные значения: сначала
 * недавно изменённые, затем по номеру, чтобы порядок строк не менялся от запроса к запросу
 * и страницы не теряли и не повторяли строки.
 */
export function taskListOrder(sort: SortParam<TaskSortField>): Array<[OrderColumn, Direction]> {
  const { field, desc } = parseSort(sort);
  const direction = desc ? 'desc' : 'asc';
  const order: Array<[OrderColumn, Direction]> = [[SORT_COLUMNS[field], direction]];
  if (field === 'updatedAt') order.push(['t.number', direction]);
  if (field === 'amount' || field === 'status') {
    order.push(['t.updated_at', 'desc'], ['t.number', 'desc']);
  }
  return order;
}

/** Страница списка: `page` с 1. */
export function pageOf({ page, size }: { page: number; size: number }) {
  return { limit: size, offset: (page - 1) * size };
}

/** Задание создано в периоде: `from` включительно, `to` не включая. Пустая граница — без неё. */
export function createdInPeriod(
  eb: ExpressionBuilder<DB & { t: DB['tasks'] }, 't'>,
  { from, to }: { from?: string; to?: string },
) {
  return eb.and([
    ...(from === undefined ? [] : [eb('t.created_at', '>=', new Date(from))]),
    ...(to === undefined ? [] : [eb('t.created_at', '<', new Date(to))]),
  ]);
}
