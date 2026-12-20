import type { Role } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { sessionQuery } from '@/shared/auth';
import { homePathFor, routes } from '@/shared/config/routes';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Spinner } from '@/shared/ui/spinner';
import { AppShell } from '../layout/AppShell';

/**
 * Группа страниц одной роли. Без сессии — на вход, пользователь другой роли — на свою стартовую
 * страницу. Сервер проверяет то же самое сам. Если сессия истекла, вход вернёт на страницу,
 * с которой отправил; после «Выйти» — нет: следующий пользователь начинает со своей стартовой.
 */
export function RequireRole({ role }: { role: Role }) {
  const session = useQuery(sessionQuery);
  const location = useLocation();
  const [signedOut, setSignedOut] = useState(false);

  // Сессия уже известна: неудачное перечитывание (сбой связи при возврате на вкладку или после
  // 403) раздел не размонтирует, открытая форма сохраняет введённое и ключ отправки (ADR-0003).
  // Ошибка на весь экран — только когда сессию ещё ни разу не удалось узнать.
  const user = session.data;
  if (user === undefined) {
    return session.isError ? (
      <div className="mx-auto flex min-h-svh max-w-sm items-center px-4">
        <ApiErrorAlert error={session.error} onRetry={() => void session.refetch()} />
      </div>
    ) : (
      <div className="flex min-h-svh items-center justify-center">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  if (user === null) {
    return <Navigate to={routes.login} replace state={signedOut ? null : { from: location }} />;
  }
  if (user.role !== role) {
    return <Navigate to={homePathFor(user.role)} replace />;
  }
  return <AppShell user={user} onSignOut={() => setSignedOut(true)} />;
}
