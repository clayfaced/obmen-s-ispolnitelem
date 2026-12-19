import { type ApiErrorCode, apiErrorSchema } from '@obmen/contracts';
import type { z } from 'zod';

/** Коды ошибок, которые возникают в браузере, без ответа API. */
export type ClientErrorCode = 'network_error' | 'unexpected_response';

/**
 * Ошибка запроса к API. `message` — по-русски, его можно показать как есть.
 * `status` — код HTTP; `0`, если ответа сервера нет.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode | ClientErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

interface RequestOptions {
  method?: Method;
  /** Тело изменяющего запроса. Изменяющий запрос всегда уходит в JSON, даже без тела. */
  body?: unknown;
  signal?: AbortSignal;
}

/**
 * Запрос к API приложения. Ответ проверяется схемой из пакета контрактов, ошибка API
 * становится {@link ApiError} с кодом и текстом из ответа `{ code, message, details? }`.
 * Без схемы ответ не читается: для `204` и ответов, которые не нужны.
 */
export function apiRequest<Schema extends z.ZodType>(
  path: string,
  options: RequestOptions & { schema: Schema },
): Promise<z.output<Schema>>;
export function apiRequest(path: string, options?: RequestOptions): Promise<void>;
export async function apiRequest(
  path: string,
  { method = 'GET', body, signal, schema }: RequestOptions & { schema?: z.ZodType } = {},
): Promise<unknown> {
  const mutating = method !== 'GET';
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      signal,
      credentials: 'same-origin',
      headers: mutating
        ? { Accept: 'application/json', 'Content-Type': 'application/json' }
        : { Accept: 'application/json' },
      body: mutating ? JSON.stringify(body ?? {}) : undefined,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(0, 'network_error', 'Нет связи с сервером');
  }

  if (!response.ok) throw await errorFromResponse(response);
  if (schema === undefined) return undefined;
  const parsed = schema.safeParse(await response.json().catch(() => undefined));
  if (!parsed.success) {
    throw new ApiError(response.status, 'unexpected_response', 'Сервер ответил неожиданно');
  }
  return parsed.data;
}

async function errorFromResponse(response: Response): Promise<ApiError> {
  const parsed = apiErrorSchema.safeParse(await response.json().catch(() => undefined));
  if (parsed.success) {
    const { code, message, details } = parsed.data;
    return new ApiError(response.status, code, message, details);
  }
  return new ApiError(response.status, 'unexpected_response', `Ошибка сервера: ${response.status}`);
}
