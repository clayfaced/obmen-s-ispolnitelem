/**
 * Куда ведёт «назад» карточки и как он подписан (F53): карточку оператора открывают из очереди,
 * «Всех заданий», неразобранных сообщений, сверки и журнала действий, и «назад» возвращает туда,
 * откуда пришли, — с тем же адресом, то есть с фильтрами и страницей. Лежит в `state` перехода.
 * Из очереди карточку открывают со своим состоянием (`QueueVisit`): у неё ещё прокрутка и фокус.
 */
export interface BackTo {
  /** Адрес страницы с параметрами: `/operator/tasks?status=done`. */
  path: string;
  /** Подпись «назад»: «Ко всем заданиям». */
  label: string;
}

/** Состояние перехода в карточку со страницы `location`. */
export function backToState(
  location: { pathname: string; search: string },
  label: string,
): { backTo: BackTo } {
  return { backTo: { path: `${location.pathname}${location.search}`, label } };
}

/** {@link BackTo} из `location.state`; другое состояние или его нет — `null`. */
export function readBackTo(state: unknown): BackTo | null {
  if (typeof state !== 'object' || state === null || !('backTo' in state)) return null;
  const { backTo } = state;
  if (typeof backTo !== 'object' || backTo === null) return null;
  const { path, label } = backTo as Partial<Record<keyof BackTo, unknown>>;
  return typeof path === 'string' && path.startsWith('/') && typeof label === 'string'
    ? { path, label }
    : null;
}
