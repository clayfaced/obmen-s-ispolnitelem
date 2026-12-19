import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/shared/api';
import { handleSessionError } from '@/shared/auth';

/**
 * Клиент TanStack Query приложения. Ошибки `401` и `403` любого запроса обрабатываются здесь
 * один раз: страницам не нужно думать об истёкшей сессии.
 */
export function createQueryClient(): QueryClient {
  const queryClient: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: (error) => handleSessionError(queryClient, error) }),
    mutationCache: new MutationCache({
      onError: (error) => handleSessionError(queryClient, error),
    }),
    defaultOptions: {
      queries: {
        // Ответ API с ошибкой не повторяется: повтор даст то же. Сбой сети — до двух повторов.
        retry: (failureCount, error) =>
          error instanceof ApiError && error.status >= 400 && error.status < 500
            ? false
            : failureCount < 2,
      },
    },
  });
  return queryClient;
}
