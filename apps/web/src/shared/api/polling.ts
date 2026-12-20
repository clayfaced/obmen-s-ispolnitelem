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
