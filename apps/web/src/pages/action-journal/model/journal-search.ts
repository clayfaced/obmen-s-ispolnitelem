import {
  type AuditAction,
  type AuditActorFilter,
  auditListQuerySchema,
  DEFAULT_PAGE_SIZE,
  type PageSize,
} from '@obmen/contracts';
import {
  type DayPeriod,
  EMPTY_PERIOD,
  readPeriodParams,
  writePeriodParams,
  writePeriodToApi,
} from '@/shared/lib/period';
import { readParam, type SearchCodec } from '@/shared/lib/use-search-state';

/** Фильтры журнала действий. */
export interface JournalFilters {
  /** Группа авторов или один пользователь; `null` — все авторы. */
  actor: AuditActorFilter | null;
  /** Виды действия; пусто — все. */
  kind: AuditAction[];
  /** Период по времени записи, календарные дни в поясе браузера. */
  period: DayPeriod;
}

/** Фильтры и страница журнала. Хранятся в адресе. */
export interface JournalSearch extends JournalFilters {
  page: number;
  size: PageSize;
}

export const NO_FILTERS: JournalFilters = { actor: null, kind: [], period: EMPTY_PERIOD };

const params = auditListQuerySchema.shape;

/**
 * Адрес страницы ↔ состояние журнала: те же параметры, что у API, кроме периода — в адресе
 * календарные дни, в API — моменты. Значения по умолчанию в адрес не пишутся, неверные значения
 * из адреса заменяются ими.
 */
export const journalSearchCodec: SearchCodec<JournalSearch> = {
  read(search) {
    const kinds = search.getAll('kind');
    return {
      actor: readParam(params.actor, search.get('actor')) ?? null,
      kind: readParam(params.kind, kinds.length > 0 ? kinds : null) ?? [],
      period: readPeriodParams(search),
      page: readParam(params.page, search.get('page')) ?? 1,
      size: readParam(params.size, search.get('size')) ?? DEFAULT_PAGE_SIZE,
    };
  },
  write(state) {
    const search = new URLSearchParams();
    writeFilters(search, state);
    writePeriodParams(search, state.period);
    if (state.size !== DEFAULT_PAGE_SIZE) search.set('size', String(state.size));
    if (state.page !== 1) search.set('page', String(state.page));
    return search;
  },
};

/** Параметры запроса `GET /api/operator/audit`. */
export function toApiQuery(state: JournalSearch): string {
  const search = new URLSearchParams();
  writeFilters(search, state);
  writePeriodToApi(search, state.period);
  search.set('page', String(state.page));
  search.set('size', String(state.size));
  return search.toString();
}

/** Автор и виды действия — одинаково в адрес и в API. */
function writeFilters(search: URLSearchParams, state: JournalFilters): void {
  if (state.actor !== null) search.set('actor', String(state.actor));
  for (const kind of state.kind) search.append('kind', kind);
}

/** Задан ли хоть один фильтр: от этого зависит, что сказать при пустом журнале. */
export function hasFilters(state: JournalFilters): boolean {
  return (
    state.actor !== null ||
    state.kind.length > 0 ||
    state.period.from !== null ||
    state.period.to !== null
  );
}
