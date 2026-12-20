import {
  DEFAULT_PAGE_SIZE,
  type PageSize,
  reconciliationRunListQuerySchema,
} from '@obmen/contracts';
import { readParam, type SearchCodec } from '@/shared/lib/use-search-state';

/** Страница истории запусков. Хранится в адресе. */
export interface HistorySearch {
  page: number;
  size: PageSize;
}

const params = reconciliationRunListQuerySchema.shape;

/** Адрес ↔ страница истории: значения по умолчанию в адрес не пишутся. */
export const historySearchCodec: SearchCodec<HistorySearch> = {
  read(search) {
    return {
      page: readParam(params.page, search.get('page')) ?? 1,
      size: readParam(params.size, search.get('size')) ?? DEFAULT_PAGE_SIZE,
    };
  },
  write(state) {
    const search = new URLSearchParams();
    if (state.size !== DEFAULT_PAGE_SIZE) search.set('size', String(state.size));
    if (state.page !== 1) search.set('page', String(state.page));
    return search;
  },
};

/** Параметры запроса `GET /api/operator/reconciliations`. */
export function toApiQuery(search: HistorySearch): string {
  return historySearchCodec.write(search).toString();
}
