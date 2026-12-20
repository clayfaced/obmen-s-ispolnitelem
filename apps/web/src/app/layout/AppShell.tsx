import type { SessionUser } from '@obmen/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOutIcon } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router';
import { endSession, logout } from '@/shared/auth';
import { roleLabels } from '@/shared/config/roles';
import { homePathFor } from '@/shared/config/routes';
import { cn } from '@/shared/lib/utils';
import { Button, buttonVariants } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { roleNavigation } from './role-navigation';

/**
 * Раскладка страниц роли: шапка с навигацией роли и выходом, под ней — страница.
 * `onSignOut` — пользователь нажал «Выйти»: зовётся до того, как сессия закончится.
 */
export function AppShell({ user, onSignOut }: { user: SessionUser; onSignOut: () => void }) {
  const queryClient = useQueryClient();
  const signOut = useMutation({
    mutationFn: logout,
    onMutate: onSignOut,
    // Выйти можно и без связи с сервером: сессия всё равно истечёт сама.
    onSettled: () => endSession(queryClient),
  });

  return (
    <div className="flex min-h-svh flex-col">
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center gap-6 px-4">
          <Link to={homePathFor(user.role)} className="font-semibold whitespace-nowrap">
            Обмен с исполнителем
          </Link>
          <nav aria-label="Разделы" className="flex items-center gap-1">
            {/* Ссылка с видом кнопки: Button с render добавил бы ссылке role="button". */}
            {roleNavigation[user.role].map(({ to, label, icon: Icon, counter: Counter }) => (
              <NavLink
                key={to}
                to={to}
                className={cn(buttonVariants({ variant: 'ghost' }), 'aria-[current=page]:bg-muted')}
              >
                <Icon data-icon="inline-start" />
                {label}
                {Counter !== undefined && <Counter />}
              </NavLink>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <div className="hidden text-right text-sm leading-tight sm:block">
              <div>{user.displayName}</div>
              <div className="text-muted-foreground">{roleLabels[user.role]}</div>
            </div>
            <Button variant="outline" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
              {signOut.isPending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <LogOutIcon data-icon="inline-start" />
              )}
              Выйти
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
}
