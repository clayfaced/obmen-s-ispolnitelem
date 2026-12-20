import { type QueueReason, queueReasonSchema } from '@obmen/contracts';
import type { QueueRow } from '@/entities/queue-reason';
import { readParam, type SearchCodec } from '@/shared/lib/use-search-state';
import { z } from 'zod';

/** Столбцы, по которым очередь сортируется в пределах загруженных строк. */
export const QUEUE_SORT_FIELDS = ['age', 'amount'] as const;
export type QueueSortField = (typeof QUEUE_SORT_FIELDS)[number];

/** Сортировка очереди: столбец и направление; `null` — порядок очереди (причины, старые первыми). */
export interface QueueSort {
  field: QueueSortField;
  desc: boolean;
}

/** Что задаёт вид очереди. Хранится в адресе: «назад» из карточки возвращает тот же вид. */
export interface QueueSearch {
  /** Причина в колонке слева; `null` — «Все». */
  reason: QueueReason | null;
  /** Номер задания или часть названия получателя. */
  query: string;
  sort: QueueSort | null;
}

const sortParamSchema = z
  .string()
  .regex(/^-?(age|amount)$/)
  .transform((value) => ({
    field: value.replace('-', '') as QueueSortField,
    desc: value.startsWith('-'),
  }));

export const queueSearchCodec: SearchCodec<QueueSearch> = {
  read: (params) => ({
    reason: readParam(queueReasonSchema, params.get('reason')) ?? null,
    query: params.get('q')?.trim() ?? '',
    sort: readParam(sortParamSchema, params.get('sort')) ?? null,
  }),
  write: (search) => {
    const params = new URLSearchParams();
    if (search.reason !== null) params.set('reason', search.reason);
    if (search.query !== '') params.set('q', search.query);
    if (search.sort !== null) {
      params.set('sort', `${search.sort.desc ? '-' : ''}${search.sort.field}`);
    }
    return params;
  },
};

/** Параметры адреса очереди строкой «?…»; без параметров — пустая строка. */
export function queueSearchString(search: QueueSearch): string {
  const params = queueSearchCodec.write(search).toString();
  return params === '' ? '' : `?${params}`;
}

/**
 * Поиск по загруженным строкам: «1024» и «№ 1024» — по номеру задания (начало номера),
 * иначе — по названию и коду получателя, а у расхождения без задания — по ключу операции.
 */
export function matchesQuery(row: QueueRow, query: string): boolean {
  const text = query.trim().toLowerCase();
  if (text === '') return true;
  const { task, operationKey } = row.item;
  const digits = /^№?\s*(\d+)$/.exec(text)?.[1];
  if (digits !== undefined) return task !== null && String(task.number).startsWith(digits);
  if (task === null) return operationKey.toLowerCase().includes(text);
  return (
    task.recipient.name.toLowerCase().includes(text) ||
    task.recipient.code.toLowerCase().includes(text)
  );
}
