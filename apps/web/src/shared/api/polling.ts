/** Период опроса: списки, карточки, очередь и счётчики обновляются раз в 5 с. */
export const POLL_INTERVAL_MS = 5_000;

/**
 * Одно правило свежести для всего, что опрашивает сервер: раз в 5 с, пока вкладка видна,
 * и сразу при возврате на вкладку. Добавляется в `queryOptions` запроса: `...polling`.
 *
 * Ошибка опрос не останавливает: после сбоя связи страница обновится сама. Неудачное фоновое
 * обновление оставляет в кэше прежние данные (`isError` при `data !== undefined`): страница
 * показывает их с `StaleDataNotice`, а полную ошибку — только когда данных ещё нет.
 */
export const polling = {
  refetchInterval: POLL_INTERVAL_MS,
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: true,
} as const;

/** Условие паузы опроса; функция — если оно зависит от данных запроса. */
type PollingPause<TData> = boolean | ((data: TData | undefined) => boolean);

/** Запрос, как его видят `refetchInterval` и `refetchOnWindowFocus`. */
interface PolledQuery<TData> {
  state: { data: TData | undefined };
}

/**
 * {@link polling} с паузой (ADR-0013): пока условие выполнено, страница не обновляется сама — ни
 * по таймеру, ни при возврате на вкладку. Раскрытая строка или запись, к которой пишут
 * комментарий, не уходит из-под рук, а версия карточки остаётся той, которую оператор видел,
 * когда решал: что изменилось за это время, покажет «Задание изменилось» при отправке.
 * Добавляется после опций запроса: `useQuery({ ...someQuery(id), ...pollingUnless(resolving) })`.
 */
export function pollingUnless<TData = unknown>(paused: PollingPause<TData>) {
  const isPaused = (query: PolledQuery<TData>) =>
    typeof paused === 'function' ? paused(query.state.data) : paused;
  return {
    ...polling,
    refetchInterval: (query: PolledQuery<TData>) => (isPaused(query) ? false : POLL_INTERVAL_MS),
    refetchOnWindowFocus: (query: PolledQuery<TData>) => !isPaused(query),
  };
}
