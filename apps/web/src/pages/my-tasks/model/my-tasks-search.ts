import {
  DEFAULT_INITIATOR_TASK_SORT,
  DEFAULT_PAGE_SIZE,
  type InitiatorTaskSortField,
  initiatorTaskListQuerySchema,
  type PageSize,
  type SortParam,
  type TaskStatus,
} from '@obmen/contracts';
import type { z } from 'zod';
import { type DayPeriod, formatDay, parseDay, periodToInstants } from '@/shared/lib/period';
import type { SearchCodec } from '@/shared/lib/use-search-state';

/** Фильтры над таблицей «Моих заданий». */
export interface MyTasksFilters {
  status: TaskStatus[];
  /** Период создания задания, календарные дни в поясе браузера. */
  period: DayPeriod;
  q: string;
  needsAction: boolean;
}

/** Всё, что задаёт страницу списка: фильтры, сортировка и страница. Хранится в адресе. */
export interface MyTasksSearch extends MyTasksFilters {
  page: number;
  size: PageSize;
  sort: SortParam<InitiatorTaskSortField>;
}

const params = initiatorTaskListQuerySchema.shape;

/** Значение параметра по схеме API; неверное или пустое — значение по умолчанию. */
function read<Schema extends z.ZodType>(
  schema: Schema,
  raw: string | string[] | null,
): z.output<Schema> | undefined {
  return schema.safeParse(raw ?? undefined).data;
}

/**
 * Адрес страницы ↔ состояние списка. Параметры те же, что у API, кроме периода: в адресе —
 * календарные дни «2026-12-01», в API — моменты. Значения по умолчанию в адрес не пишутся,
 * неверные значения из адреса заменяются ими.
 */
export const myTasksSearchCodec: SearchCodec<MyTasksSearch> = {
  read(search) {
    const statuses = search.getAll('status');
    let from = parseDay(search.get('from'));
    let to = parseDay(search.get('to'));
    if (from !== null && to !== null && from > to) [from, to] = [to, from];
    return {
      status: read(params.status, statuses.length > 0 ? statuses : null) ?? [],
      period: { from, to },
      q: read(params.q, search.get('q')) ?? '',
      needsAction: read(params.needsAction, search.get('needsAction')) ?? false,
      page: read(params.page, search.get('page')) ?? 1,
      size: read(params.size, search.get('size')) ?? DEFAULT_PAGE_SIZE,
      sort: read(params.sort, search.get('sort')) ?? DEFAULT_INITIATOR_TASK_SORT,
    };
  },
  write(state) {
    const search = new URLSearchParams();
    for (const status of state.status) search.append('status', status);
    if (state.period.from !== null) search.set('from', formatDay(state.period.from));
    if (state.period.to !== null) search.set('to', formatDay(state.period.to));
    if (state.q !== '') search.set('q', state.q);
    if (state.needsAction) search.set('needsAction', 'true');
    if (state.sort !== DEFAULT_INITIATOR_TASK_SORT) search.set('sort', state.sort);
    if (state.size !== DEFAULT_PAGE_SIZE) search.set('size', String(state.size));
    if (state.page !== 1) search.set('page', String(state.page));
    return search;
  },
};

/** Параметры запроса `GET /api/initiator/tasks`: период — моменты начала дней в поясе браузера. */
export function toApiQuery(state: MyTasksSearch): string {
  const search = new URLSearchParams();
  for (const status of state.status) search.append('status', status);
  const { from, to } = periodToInstants(state.period);
  if (from !== undefined) search.set('from', from);
  if (to !== undefined) search.set('to', to);
  if (state.q !== '') search.set('q', state.q);
  if (state.needsAction) search.set('needsAction', 'true');
  search.set('page', String(state.page));
  search.set('size', String(state.size));
  search.set('sort', state.sort);
  return search.toString();
}

/** Задан ли хоть один фильтр: от этого зависит, что сказать при пустом списке. */
export function hasFilters(state: MyTasksFilters): boolean {
  return (
    state.status.length > 0 ||
    state.period.from !== null ||
    state.period.to !== null ||
    state.q !== '' ||
    state.needsAction
  );
}

export const NO_FILTERS: MyTasksFilters = {
  status: [],
  period: { from: null, to: null },
  q: '',
  needsAction: false,
};
