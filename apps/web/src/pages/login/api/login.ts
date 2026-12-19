import {
  type DemoAccountsResponse,
  demoAccountsResponseSchema,
  type LoginRequest,
  type SessionUser,
  sessionUserSchema,
} from '@obmen/contracts';
import { queryOptions } from '@tanstack/react-query';
import { ApiError, apiRequest } from '@/shared/api';

export function login(credentials: LoginRequest): Promise<SessionUser> {
  return apiRequest('/api/auth/login', {
    method: 'POST',
    body: credentials,
    schema: sessionUserSchema,
  });
}

/** Демо-учётные записи для входа в один клик; в рабочем профиле их нет — `null`. */
export const demoAccountsQuery = queryOptions({
  queryKey: ['demo-accounts'],
  queryFn: async ({ signal }): Promise<DemoAccountsResponse | null> => {
    try {
      return await apiRequest('/api/auth/demo-accounts', {
        schema: demoAccountsResponseSchema,
        signal,
      });
    } catch (error) {
      if (error instanceof ApiError && error.code === 'not_found') return null;
      throw error;
    }
  },
  staleTime: Infinity,
});
