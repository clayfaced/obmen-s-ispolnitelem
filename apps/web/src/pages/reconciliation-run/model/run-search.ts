import {
  DEFAULT_PAGE_SIZE,
  MISMATCH_CATEGORIES,
  type MismatchCategory,
  type PageSize,
  pageParamSchema,
  pageSizeParamSchema,
} from '@obmen/contracts';
import { z } from 'zod';
import { readParam, type SearchCodec } from '@/shared/lib/use-search-state';

/** Категория несовпадений на странице запуска и страница таблицы. Хранятся в адресе. */
export interface RunSearch {
  /** `null` — все несовпадения. */
  category: MismatchCategory | null;
  page: number;
  size: PageSize;
}

const categorySchema = z.enum(MISMATCH_CATEGORIES);

/** Адрес ↔ состояние: значения по умолчанию в адрес не пишутся, неверные заменяются ими. */
export const runSearchCodec: SearchCodec<RunSearch> = {
  read(search) {
    return {
      category: readParam(categorySchema, search.get('category')) ?? null,
      page: readParam(pageParamSchema, search.get('page')) ?? 1,
      size: readParam(pageSizeParamSchema, search.get('size')) ?? DEFAULT_PAGE_SIZE,
    };
  },
  write(state) {
    const search = new URLSearchParams();
    if (state.category !== null) search.set('category', state.category);
    if (state.size !== DEFAULT_PAGE_SIZE) search.set('size', String(state.size));
    if (state.page !== 1) search.set('page', String(state.page));
    return search;
  },
};

/** Адрес с категорией: смена категории начинает таблицу с первой страницы. */
export function searchWithCategory(current: RunSearch, category: MismatchCategory | null): string {
  const search = runSearchCodec.write({ ...current, category, page: 1 }).toString();
  return search === '' ? '' : `?${search}`;
}
