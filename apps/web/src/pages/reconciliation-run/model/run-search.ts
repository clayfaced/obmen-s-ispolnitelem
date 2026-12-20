import { MISMATCH_CATEGORIES, type MismatchCategory } from '@obmen/contracts';
import { z } from 'zod';
import { RECORD_PARAM } from '@/shared/config/routes';
import { type ListPages, readListPages, writeListPages } from '@/shared/lib/list-search';
import { readParam, type SearchCodec } from '@/shared/lib/use-search-state';

/** Категория несовпадений на странице запуска и страница таблицы. Хранятся в адресе. */
export interface RunSearch extends ListPages {
  /** `null` — все несовпадения. */
  category: MismatchCategory | null;
  /**
   * Запись очереди, расхождение которой раскрыть при открытии (из очереди или карточки).
   * Страница раскрывает его и убирает параметр из адреса.
   */
  record: string | null;
}

const categorySchema = z.enum(MISMATCH_CATEGORIES);
const recordSchema = z.string().regex(/^\d{1,18}$/);

/** Адрес ↔ состояние: значения по умолчанию в адрес не пишутся, неверные заменяются ими. */
export const runSearchCodec: SearchCodec<RunSearch> = {
  read(search) {
    return {
      category: readParam(categorySchema, search.get('category')) ?? null,
      ...readListPages(search),
      record: readParam(recordSchema, search.get(RECORD_PARAM)) ?? null,
    };
  },
  write(state) {
    const search = new URLSearchParams();
    if (state.category !== null) search.set('category', state.category);
    writeListPages(search, state);
    if (state.record !== null) search.set(RECORD_PARAM, state.record);
    return search;
  },
};

/** Адрес с категорией: смена категории начинает таблицу с первой страницы. */
export function searchWithCategory(current: RunSearch, category: MismatchCategory | null): string {
  const search = runSearchCodec.write({ ...current, category, page: 1, record: null }).toString();
  return search === '' ? '' : `?${search}`;
}
