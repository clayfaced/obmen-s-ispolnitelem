import {
  DEFAULT_PAGE_SIZE,
  type PageSize,
  pageParamSchema,
  pageSizeParamSchema,
} from '@obmen/contracts';
import { startOfDay, startOfMonth } from 'date-fns';
import {
  formatDay,
  readPeriodParams,
  writePeriodParams,
  writePeriodToApi,
} from '@/shared/lib/period';
import { readParam, type SearchCodec } from '@/shared/lib/use-search-state';

/** Период отчёта: календарные дни в поясе браузера, оба конца включительно. */
export interface ReportPeriod {
  from: Date;
  to: Date;
}

/** Всё, что задаёт страницу отчёта: период и страница таблицы. Хранится в адресе. */
export interface CompletionReportSearch {
  period: ReportPeriod;
  page: number;
  size: PageSize;
}

/** Период по умолчанию — текущий месяц по сегодняшний день. */
export function currentMonth(today = new Date()): ReportPeriod {
  return { from: startOfMonth(today), to: startOfDay(today) };
}

function samePeriod(a: ReportPeriod, b: ReportPeriod): boolean {
  return formatDay(a.from) === formatDay(b.from) && formatDay(a.to) === formatDay(b.to);
}

/**
 * Адрес страницы ↔ состояние отчёта: `?from=2026-12-01&to=2026-12-19&page=2`. Отчёт всегда
 * за период: без любого из концов в адресе — текущий месяц. Значения по умолчанию в адрес
 * не пишутся.
 */
export const completionReportSearchCodec: SearchCodec<CompletionReportSearch> = {
  read(search) {
    const { from, to } = readPeriodParams(search);
    return {
      period: from !== null && to !== null ? { from, to } : currentMonth(),
      page: readParam(pageParamSchema, search.get('page')) ?? 1,
      size: readParam(pageSizeParamSchema, search.get('size')) ?? DEFAULT_PAGE_SIZE,
    };
  },
  write(state) {
    const search = new URLSearchParams();
    if (!samePeriod(state.period, currentMonth())) writePeriodParams(search, state.period);
    if (state.size !== DEFAULT_PAGE_SIZE) search.set('size', String(state.size));
    if (state.page !== 1) search.set('page', String(state.page));
    return search;
  },
};

/**
 * Параметры `GET /api/initiator/report`: период — от начала первого дня до начала дня после
 * последнего в поясе браузера. Страница таблицы в запрос не входит: отчёт приходит целиком.
 */
export function toApiQuery({ period }: CompletionReportSearch): string {
  const search = new URLSearchParams();
  writePeriodToApi(search, period);
  return search.toString();
}
