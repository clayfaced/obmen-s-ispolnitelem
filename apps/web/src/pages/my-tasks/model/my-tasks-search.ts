import {
  DEFAULT_INITIATOR_TASK_SORT,
  type InitiatorTaskSortField,
  initiatorTaskListQuerySchema,
  type TaskStatus,
} from '@obmen/contracts';
import {
  type ListPaging,
  readListPaging,
  writeListPaging,
  writeListPagingToApi,
} from '@/shared/lib/list-search';
import {
  type DayPeriod,
  EMPTY_PERIOD,
  readPeriodParams,
  writePeriodParams,
  writePeriodToApi,
} from '@/shared/lib/period';
import { readParam as read, type SearchCodec } from '@/shared/lib/use-search-state';

/** Фильтры над таблицей «Моих заданий». */
export interface MyTasksFilters {
  status: TaskStatus[];
  /** Период создания задания, календарные дни в поясе браузера. */
  period: DayPeriod;
  q: string;
  needsAction: boolean;
}

/** Всё, что задаёт страницу списка: фильтры, сортировка и страница. Хранится в адресе. */
export interface MyTasksSearch extends MyTasksFilters, ListPaging<InitiatorTaskSortField> {}

const params = initiatorTaskListQuerySchema.shape;

/**
 * Адрес страницы ↔ состояние списка. Параметры те же, что у API, кроме периода: в адресе —
 * календарные дни «2026-12-01», в API — моменты. Значения по умолчанию в адрес не пишутся,
 * неверные значения из адреса заменяются ими.
 */
export const myTasksSearchCodec: SearchCodec<MyTasksSearch> = {
  read(search) {
    const statuses = search.getAll('status');
    return {
      status: read(params.status, statuses.length > 0 ? statuses : null) ?? [],
      period: readPeriodParams(search),
      q: read(params.q, search.get('q')) ?? '',
      needsAction: read(params.needsAction, search.get('needsAction')) ?? false,
      ...readListPaging(search, params.sort, DEFAULT_INITIATOR_TASK_SORT),
    };
  },
  write(state) {
    const search = new URLSearchParams();
    writeFilters(search, state);
    writePeriodParams(search, state.period);
    writeListPaging(search, state, DEFAULT_INITIATOR_TASK_SORT);
    return search;
  },
};

/** Параметры запроса `GET /api/initiator/tasks`: период — моменты начала дней в поясе браузера. */
export function toApiQuery(state: MyTasksSearch): string {
  const search = new URLSearchParams();
  writeFilters(search, state);
  writePeriodToApi(search, state.period);
  writeListPagingToApi(search, state);
  return search.toString();
}

/** Фильтры, кроме периода, — одинаково в адрес и в API. */
function writeFilters(search: URLSearchParams, state: MyTasksFilters): void {
  for (const status of state.status) search.append('status', status);
  if (state.q !== '') search.set('q', state.q);
  if (state.needsAction) search.set('needsAction', 'true');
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
  period: EMPTY_PERIOD,
  q: '',
  needsAction: false,
};
