import {
  DEFAULT_PAGE_SIZE,
  type PageSize,
  pageParamSchema,
  pageSizeParamSchema,
  type SortParam,
} from '@obmen/contracts';
import { useCallback } from 'react';
import type { NavigateOptions } from 'react-router';
import type { z } from 'zod';
import { readParam, type SearchCodec, useSearchState } from './use-search-state';

/** Страница и размер страницы: общая часть состояния страниц списков. */
export interface ListPages {
  page: number;
  size: PageSize;
}

/** Страница, размер страницы и сортировка — у списков с выбором сортировки. */
export interface ListPaging<Field extends string> extends ListPages {
  sort: SortParam<Field>;
}

/** Страница и размер из адреса; неверные значения — по умолчанию. */
export function readListPages(params: URLSearchParams): ListPages {
  return {
    page: readParam(pageParamSchema, params.get('page')) ?? 1,
    size: readParam(pageSizeParamSchema, params.get('size')) ?? DEFAULT_PAGE_SIZE,
  };
}

/** Страница и размер в адрес — только те, что не по умолчанию. */
export function writeListPages(params: URLSearchParams, pages: ListPages): void {
  if (pages.size !== DEFAULT_PAGE_SIZE) params.set('size', String(pages.size));
  if (pages.page !== 1) params.set('page', String(pages.page));
}

/** Страница и размер в запрос к API — всегда. */
export function writeListPagesToApi(params: URLSearchParams, pages: ListPages): void {
  params.set('page', String(pages.page));
  params.set('size', String(pages.size));
}

/**
 * Страница, размер и сортировка из адреса; неверные значения — по умолчанию. `sortSchema` —
 * параметр `sort` из схемы запроса списка в контрактах.
 */
export function readListPaging<Field extends string>(
  params: URLSearchParams,
  sortSchema: z.ZodType<SortParam<Field>>,
  defaultSort: SortParam<Field>,
): ListPaging<Field> {
  return {
    ...readListPages(params),
    sort: readParam(sortSchema, params.get('sort')) ?? defaultSort,
  };
}

/** Страница, размер и сортировка в адрес — только те, что не по умолчанию. */
export function writeListPaging<Field extends string>(
  params: URLSearchParams,
  paging: ListPaging<Field>,
  defaultSort: SortParam<Field>,
): void {
  if (paging.sort !== defaultSort) params.set('sort', paging.sort);
  writeListPages(params, paging);
}

/** Страница, размер и сортировка в запрос к API — всегда. */
export function writeListPagingToApi<Field extends string>(
  params: URLSearchParams,
  paging: ListPaging<Field>,
): void {
  writeListPagesToApi(params, paging);
  params.set('sort', paging.sort);
}

/**
 * Состояние страницы списка в адресе ({@link useSearchState}) и два способа его менять:
 * `setFilters` — фильтр изменился, список с первой страницы; `setText` — то же для поля поиска,
 * но без новой записи в истории на каждую набранную строку.
 */
export function useListSearch<State extends ListPages>(codec: SearchCodec<State>) {
  const [search, update] = useSearchState(codec);

  const setFilters = useCallback(
    (change: Partial<State>, options?: NavigateOptions) =>
      update((current) => ({ ...current, ...change, page: 1 }), options),
    [update],
  );
  const setText = useCallback(
    <Field extends keyof State>(field: Field, text: State[Field]) =>
      update(
        (current) => (current[field] === text ? current : { ...current, [field]: text, page: 1 }),
        {
          replace: true,
        },
      ),
    [update],
  );

  return { search, update, setFilters, setText };
}
