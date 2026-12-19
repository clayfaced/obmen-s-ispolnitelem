import type { Role } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { Navigate, useLocation } from 'react-router';
import { sessionQuery } from '@/shared/auth';
import { homePathFor, routes } from '@/shared/config/routes';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { AppShell } from '../layout/AppShell';

/**
 * Группа страниц одной роли. Без сессии — на вход (после входа вернёт обратно),
 * пользователь другой роли — на свою стартовую страницу. Сервер проверяет то же самое сам.
 */
export function RequireRole({ role }: { role: Role }) {
  const session = useQuery(sessionQuery);
  const location = useLocation();

  if (session.isPending) {
    return (
      <div className="flex min-h-svh items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  if (session.isError) {
    return (
      <div className="mx-auto flex min-h-svh max-w-sm items-center px-4">
        <ApiErrorAlert
          error={session.error}
          action={
            <Button size="sm" variant="outline" onClick={() => void session.refetch()}>
              Повторить
            </Button>
          }
        />
      </div>
    );
  }
  if (session.data === null) {
    return <Navigate to={routes.login} replace state={{ from: location }} />;
  }
  if (session.data.role !== role) {
    return <Navigate to={homePathFor(session.data.role)} replace />;
  }
  return <AppShell user={session.data} />;
}
