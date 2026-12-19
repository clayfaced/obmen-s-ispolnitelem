import { useCallback, useMemo } from 'react';
import { type NavigateOptions, useSearchParams } from 'react-router';

/** Как состояние страницы лежит в адресе: чтение с значениями по умолчанию и запись без них. */
export interface SearchCodec<State> {
  read(params: URLSearchParams): State;
  write(state: State): URLSearchParams;
}

/**
 * Состояние страницы в параметрах адреса: ссылку можно передать, обновление страницы его
 * не сбрасывает, «Назад» возвращает прежнее. `codec` — объект модуля, а не новый на каждый рендер.
 *
 * `update` принимает изменённые поля или функцию от текущего состояния. По умолчанию
 * изменение добавляет запись в историю; `{ replace: true }` — для ввода по буквам.
 */
export function useSearchState<State>(codec: SearchCodec<State>) {
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => codec.read(params), [codec, params]);

  const update = useCallback(
    (change: Partial<State> | ((current: State) => State), options?: NavigateOptions) => {
      setParams((current) => {
        const before = codec.read(current);
        const after = typeof change === 'function' ? change(before) : { ...before, ...change };
        return codec.write(after);
      }, options);
    },
    [codec, setParams],
  );

  return [state, update] as const;
}
