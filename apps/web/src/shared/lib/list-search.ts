import { DEFAULT_PAGE_SIZE, type PageSize, type SortParam } from '@obmen/contracts';
import { useCallback } from 'react';
import type { NavigateOptions } from 'react-router';
import type { z } from 'zod';
import { readParam, type SearchCodec, useSearchState } from './use-search-state';

/** Страница, размер страницы и сортировка: общая часть состояния страниц списков. */
export interface ListPaging<Field extends string> {
  page: number;
  size: PageSize;
  sort: SortParam<Field>;
}

/** Схемы параметров `page`, `size` и `sort` из схемы запроса списка в контрактах. */
interface ListPagingSchemas<Field extends string> {
  page: z.ZodType<number>;
  size: z.ZodType<PageSize>;
  sort: z.ZodType<SortParam<Field>>;
}

/** Страница, размер и сортировка из адреса; неверные значения — по умолчанию. */
export function readListPaging<Field extends string>(
  params: URLSearchParams,
  schemas: ListPagingSchemas<Field>,
  defaultSort: SortParam<Field>,
): ListPaging<Field> {
  return {
    page: readParam(schemas.page, params.get('page')) ?? 1,
    size: readParam(schemas.size, params.get('size')) ?? DEFAULT_PAGE_SIZE,
    sort: readParam(schemas.sort, params.get('sort')) ?? defaultSort,
  };
}

/** Страница, размер и сортировка в адрес — только те, что не по умолчанию. */
export function writeListPaging<Field extends string>(
  params: URLSearchParams,
  paging: ListPaging<Field>,
  defaultSort: SortParam<Field>,
): void {
  if (paging.sort !== defaultSort) params.set('sort', paging.sort);
  if (paging.size !== DEFAULT_PAGE_SIZE) params.set('size', String(paging.size));
  if (paging.page !== 1) params.set('page', String(paging.page));
}

/** Страница, размер и сортировка в запрос к API — всегда. */
export function writeListPagingToApi<Field extends string>(
  params: URLSearchParams,
  paging: ListPaging<Field>,
): void {
  params.set('page', String(paging.page));
  params.set('size', String(paging.size));
  params.set('sort', paging.sort);
}

/**
 * Состояние страницы списка в адресе ({@link useSearchState}) и два способа его менять:
 * `setFilters` — фильтр изменился, список с первой страницы; `setText` — то же для поля поиска,
 * но без новой записи в истории на каждую набранную строку.
 */
export function useListSearch<State extends ListPaging<string>>(codec: SearchCodec<State>) {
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
