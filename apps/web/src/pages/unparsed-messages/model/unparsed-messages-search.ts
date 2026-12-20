import {
  DEFAULT_PAGE_SIZE,
  DEFAULT_UNPARSED_MESSAGE_STATE,
  type PageSize,
  type UnparsedMessageState,
  unparsedMessageListQuerySchema,
} from '@obmen/contracts';
import { readParam, type SearchCodec } from '@/shared/lib/use-search-state';

/** Фильтр и страница списка неразобранных сообщений. Хранятся в адресе. */
export interface UnparsedMessagesSearch {
  state: UnparsedMessageState;
  page: number;
  size: PageSize;
}

const params = unparsedMessageListQuerySchema.shape;

/**
 * Адрес страницы ↔ состояние списка: те же параметры, что у API. Значения по умолчанию в адрес
 * не пишутся, неверные значения из адреса заменяются ими.
 */
export const unparsedMessagesSearchCodec: SearchCodec<UnparsedMessagesSearch> = {
  read(search) {
    return {
      state: readParam(params.state, search.get('state')) ?? DEFAULT_UNPARSED_MESSAGE_STATE,
      page: readParam(params.page, search.get('page')) ?? 1,
      size: readParam(params.size, search.get('size')) ?? DEFAULT_PAGE_SIZE,
    };
  },
  write(state) {
    const search = new URLSearchParams();
    if (state.state !== DEFAULT_UNPARSED_MESSAGE_STATE) search.set('state', state.state);
    if (state.size !== DEFAULT_PAGE_SIZE) search.set('size', String(state.size));
    if (state.page !== 1) search.set('page', String(state.page));
    return search;
  },
};

/** Адрес страницы с фильтром: смена фильтра начинает список с первой страницы. */
export function searchWithState(
  current: UnparsedMessagesSearch,
  state: UnparsedMessageState,
): string {
  const search = unparsedMessagesSearchCodec.write({ ...current, state, page: 1 }).toString();
  return search === '' ? '' : `?${search}`;
}

/** Параметры запроса `GET /api/operator/unparsed-messages`. */
export function toApiQuery({ state, page, size }: UnparsedMessagesSearch): string {
  return new URLSearchParams({ state, page: String(page), size: String(size) }).toString();
}
