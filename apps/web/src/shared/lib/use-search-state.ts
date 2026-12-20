import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { type NavigateOptions, useSearchParams } from 'react-router';
import type { z } from 'zod';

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
 *
 * Изменение ложится на последние параметры адреса, даже если `update` взят из прошлого рендера:
 * поле поиска отдаёт строку через паузу, и за паузу могли сменить причину или фильтр.
 * `setSearchParams` React Router передаёт в функцию параметры своего рендера, поэтому
 * последние параметры хранятся здесь: из адреса после каждого рендера и сразу после своего
 * изменения — второе изменение подряд ляжет на первое, не дожидаясь нового адреса.
 */
export function useSearchState<State>(codec: SearchCodec<State>) {
  const [params, setParams] = useSearchParams();
  const state = useMemo(() => codec.read(params), [codec, params]);
  const latest = useRef(params);
  useLayoutEffect(() => {
    latest.current = params;
  }, [params]);

  const update = useCallback(
    (change: Partial<State> | ((current: State) => State), options?: NavigateOptions) => {
      const before = codec.read(latest.current);
      const after = typeof change === 'function' ? change(before) : { ...before, ...change };
      const next = codec.write(after);
      latest.current = next;
      setParams(next, options);
    },
    [codec, setParams],
  );

  return [state, update] as const;
}

/**
 * Значение параметра адреса по схеме параметра API. Неверное или пустое — `undefined`:
 * кодек подставляет значение по умолчанию, и мусор в адресе не ломает страницу.
 */
export function readParam<Schema extends z.ZodType>(
  schema: Schema,
  raw: string | string[] | null,
): z.output<Schema> | undefined {
  return schema.safeParse(raw ?? undefined).data;
}
