import { type SessionUser, sessionUserSchema } from '@obmen/contracts';
import { type QueryClient, queryOptions } from '@tanstack/react-query';
import { ApiError, apiRequest } from '@/shared/api';

/**
 * Пользователь текущей сессии или `null`, если сессии нет. Сессия живёт в cookie `HttpOnly`:
 * интерфейс узнаёт о ней только из `GET /api/auth/me`.
 */
export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: async ({ signal }): Promise<SessionUser | null> => {
    try {
      return await apiRequest('/api/auth/me', { schema: sessionUserSchema, signal });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'unauthorized') return null;
      throw error;
    }
  },
  // При возврате на вкладку сессия перепроверяется: за время отсутствия она могла истечь.
  staleTime: 60_000,
});

/** После входа: данные прежнего пользователя не должны попасть на экран нового. */
export function startSession(queryClient: QueryClient, user: SessionUser): void {
  queryClient.setQueryData(sessionQuery.queryKey, user);
  removeAllButSession(queryClient);
}

/** После выхода или истечения сессии: маршруты ролей уводят на вход, данные удаляются. */
export function endSession(queryClient: QueryClient): void {
  queryClient.setQueryData(sessionQuery.queryKey, null);
  removeAllButSession(queryClient);
}

// Сам запрос сессии остаётся в кэше: на него подписаны маршруты ролей и узнают о смене сразу.
function removeAllButSession(queryClient: QueryClient): void {
  queryClient.removeQueries({
    predicate: (query) => query.queryKey[0] !== sessionQuery.queryKey[0],
  });
}

/**
 * Реакция на ошибку любого запроса: `401` — сессия истекла, `403` — роль не та, что знает
 * интерфейс (например, в другой вкладке вошли другим пользователем). Подключается в `QueryClient`.
 */
export function handleSessionError(queryClient: QueryClient, error: unknown): void {
  if (!(error instanceof ApiError)) return;
  if (error.code === 'unauthorized') endSession(queryClient);
  if (error.code === 'forbidden') void queryClient.invalidateQueries(sessionQuery);
}

export async function logout(): Promise<void> {
  await apiRequest('/api/auth/logout', { method: 'POST' });
}
