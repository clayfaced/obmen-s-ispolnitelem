import {
  DEFAULT_UNPARSED_MESSAGE_STATE,
  type UnparsedMessageState,
  unparsedMessageListQuerySchema,
} from '@obmen/contracts';
import {
  type ListPages,
  readListPages,
  writeListPages,
  writeListPagesToApi,
} from '@/shared/lib/list-search';
import { readParam, type SearchCodec } from '@/shared/lib/use-search-state';

/** Фильтр и страница списка неразобранных сообщений. Хранятся в адресе. */
export interface UnparsedMessagesSearch extends ListPages {
  state: UnparsedMessageState;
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
      ...readListPages(search),
    };
  },
  write(state) {
    const search = new URLSearchParams();
    if (state.state !== DEFAULT_UNPARSED_MESSAGE_STATE) search.set('state', state.state);
    writeListPages(search, state);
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
export function toApiQuery(state: UnparsedMessagesSearch): string {
  const search = new URLSearchParams({ state: state.state });
  writeListPagesToApi(search, state);
  return search.toString();
}
