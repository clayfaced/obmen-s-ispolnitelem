import { type ListPages, readListPages, writeListPages } from '@/shared/lib/list-search';
import type { SearchCodec } from '@/shared/lib/use-search-state';

/** Страница истории запусков. Хранится в адресе. */
export type HistorySearch = ListPages;

/** Адрес ↔ страница истории: значения по умолчанию в адрес не пишутся. */
export const historySearchCodec: SearchCodec<HistorySearch> = {
  read: readListPages,
  write(state) {
    const search = new URLSearchParams();
    writeListPages(search, state);
    return search;
  },
};

/** Параметры запроса `GET /api/operator/reconciliations`. */
export function toApiQuery(search: HistorySearch): string {
  return historySearchCodec.write(search).toString();
}
