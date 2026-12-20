import {
  DEFAULT_OPERATOR_TASK_SORT,
  type OperatorTaskSortField,
  operatorTaskListQuerySchema,
  type TaskStatus,
  taskNumberParamSchema,
  type TechState,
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

/** Фильтры над таблицей «Всех заданий». */
export interface OperatorTasksFilters {
  /** Номер задания или ключ операции, как их ввёл оператор. */
  numberOrKey: string;
  initiatorId: number | null;
  /** Часть названия или кода получателя. */
  recipient: string;
  status: TaskStatus[];
  techState: TechState[];
  /** Период создания задания, календарные дни в поясе браузера. */
  period: DayPeriod;
  closedByOperator: boolean;
}

/** Всё, что задаёт страницу списка: фильтры, сортировка и страница. Хранится в адресе. */
export interface OperatorTasksSearch
  extends OperatorTasksFilters, ListPaging<OperatorTaskSortField> {}

const params = operatorTaskListQuerySchema.shape;

/** Что ввёл оператор в поле «Номер или ключ операции»: номер, ключ или ни то ни другое. */
export type NumberOrKey =
  | { kind: 'none' }
  | { kind: 'number'; number: number }
  | { kind: 'operationKey'; operationKey: string }
  | { kind: 'invalid' };

/** «1024», «№ 1024» — номер; UUID целиком — ключ операции; пусто — поиска нет. */
export function parseNumberOrKey(text: string): NumberOrKey {
  const trimmed = text.trim();
  if (trimmed === '') return { kind: 'none' };
  const digits = /^№?\s*(\d+)$/.exec(trimmed)?.[1];
  if (digits !== undefined) {
    const number = taskNumberParamSchema.safeParse(digits);
    return number.success ? { kind: 'number', number: number.data } : { kind: 'invalid' };
  }
  const key = params.operationKey.safeParse(trimmed);
  return key.success && key.data !== undefined
    ? { kind: 'operationKey', operationKey: key.data }
    : { kind: 'invalid' };
}

/**
 * Адрес страницы ↔ состояние списка. Параметры те же, что у API, кроме двух:
 * - `numberOrKey` — строка поля «Номер или ключ операции»; в API она уходит как `number` или `operationKey`;
 * - период — календарные дни «2026-12-01», в API — моменты.
 * Значения по умолчанию в адрес не пишутся, неверные значения из адреса заменяются ими.
 */
export const operatorTasksSearchCodec: SearchCodec<OperatorTasksSearch> = {
  read(search) {
    const statuses = search.getAll('status');
    const techStates = search.getAll('techState');
    return {
      numberOrKey: (search.get('numberOrKey') ?? '').trim().slice(0, 100),
      initiatorId: read(params.initiatorId, search.get('initiatorId')) ?? null,
      recipient: read(params.recipient, search.get('recipient')) ?? '',
      status: read(params.status, statuses.length > 0 ? statuses : null) ?? [],
      techState: read(params.techState, techStates.length > 0 ? techStates : null) ?? [],
      period: readPeriodParams(search),
      closedByOperator: read(params.closedByOperator, search.get('closedByOperator')) ?? false,
      ...readListPaging(search, params.sort, DEFAULT_OPERATOR_TASK_SORT),
    };
  },
  write(state) {
    const search = new URLSearchParams();
    if (state.numberOrKey !== '') search.set('numberOrKey', state.numberOrKey);
    writeFilters(search, state);
    writePeriodParams(search, state.period);
    writeListPaging(search, state, DEFAULT_OPERATOR_TASK_SORT);
    return search;
  },
};

/**
 * Параметры запроса `GET /api/operator/tasks`. Строка поиска, которая не номер и не ключ
 * операции, — `null`: такой запрос не отправляется.
 */
export function toApiQuery(state: OperatorTasksSearch): string | null {
  const search = new URLSearchParams();
  const numberOrKey = parseNumberOrKey(state.numberOrKey);
  if (numberOrKey.kind === 'invalid') return null;
  if (numberOrKey.kind === 'number') search.set('number', String(numberOrKey.number));
  if (numberOrKey.kind === 'operationKey') search.set('operationKey', numberOrKey.operationKey);
  writeFilters(search, state);
  writePeriodToApi(search, state.period);
  writeListPagingToApi(search, state);
  return search.toString();
}

/** Фильтры, кроме строки поиска номера или ключа и периода, — одинаково в адрес и в API. */
function writeFilters(search: URLSearchParams, state: OperatorTasksFilters): void {
  if (state.initiatorId !== null) search.set('initiatorId', String(state.initiatorId));
  if (state.recipient !== '') search.set('recipient', state.recipient);
  for (const status of state.status) search.append('status', status);
  for (const techState of state.techState) search.append('techState', techState);
  if (state.closedByOperator) search.set('closedByOperator', 'true');
}

/** Задан ли хоть один фильтр: от этого зависит, что сказать при пустом списке. */
export function hasFilters(state: OperatorTasksFilters): boolean {
  return (
    state.numberOrKey !== '' ||
    state.initiatorId !== null ||
    state.recipient !== '' ||
    state.status.length > 0 ||
    state.techState.length > 0 ||
    state.period.from !== null ||
    state.period.to !== null ||
    state.closedByOperator
  );
}

export const NO_FILTERS: OperatorTasksFilters = {
  numberOrKey: '',
  initiatorId: null,
  recipient: '',
  status: [],
  techState: [],
  period: EMPTY_PERIOD,
  closedByOperator: false,
};
