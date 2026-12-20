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
  /** Одно сообщение — переход из журнала обмена карточки; `null` — весь список фильтра. */
  message: string | null;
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
      message: readParam(params.message, search.get('message')) ?? null,
      ...readListPages(search),
    };
  },
  write(state) {
    const search = new URLSearchParams();
    if (state.state !== DEFAULT_UNPARSED_MESSAGE_STATE) search.set('state', state.state);
    if (state.message !== null) search.set('message', state.message);
    writeListPages(search, state);
    return search;
  },
};

/**
 * Адрес страницы с фильтром: смена фильтра начинает список с первой страницы и показывает весь
 * список, а не одно сообщение.
 */
export function searchWithState(
  current: UnparsedMessagesSearch,
  state: UnparsedMessageState,
): string {
  const search = unparsedMessagesSearchCodec
    .write({ ...current, state, page: 1, message: null })
    .toString();
  return search === '' ? '' : `?${search}`;
}

/** Параметры запроса `GET /api/operator/unparsed-messages`. */
export function toApiQuery(state: UnparsedMessagesSearch): string {
  const search = new URLSearchParams({ state: state.state });
  if (state.message !== null) search.set('message', state.message);
  writeListPagesToApi(search, state);
  return search.toString();
}
