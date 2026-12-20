import type { SessionUser } from '@obmen/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOutIcon } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router';
import { endSession, logout } from '@/shared/auth';
import { roleLabels } from '@/shared/config/roles';
import { homePathFor } from '@/shared/config/routes';
import { cn } from 'cn';
import { Button, buttonVariants } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { TooltipProvider } from '@/shared/ui/tooltip';
import { roleNavigation } from './role-navigation';

/**
 * Одна сетка для шапки и страниц (находка F29 этапа 6): одна наибольшая ширина и одни поля,
 * поэтому край шапки и край страницы совпадают. Ширина рассчитана на рабочее место оператора:
 * колонка причин, таблица и карточка с колонкой справа.
 */
const PAGE_GRID = 'mx-auto w-full max-w-screen-2xl px-4 sm:px-6';

/** Подсказки после первой открываются без задержки: так их можно смотреть подряд. */
const TOOLTIP_DELAY_MS = 200;

/**
 * Раскладка страниц роли: шапка с навигацией роли и выходом, под ней — страница.
 * На узком экране навигация уходит второй строкой и переносится, «Выйти» остаётся в первой
 * (F31). `onSignOut` — пользователь нажал «Выйти»: зовётся до того, как сессия закончится.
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
    <TooltipProvider delay={TOOLTIP_DELAY_MS}>
      <div className="flex min-h-svh flex-col">
        <header className="border-b">
          <div
            className={cn(
              PAGE_GRID,
              'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2 md:min-h-14 md:grid-cols-[auto_minmax(0,1fr)_auto]',
            )}
          >
            <Link
              to={homePathFor(user.role)}
              className="col-start-1 row-start-1 truncate font-semibold"
            >
              Обмен с исполнителем
            </Link>
            <nav
              aria-label="Разделы"
              className="col-span-2 col-start-1 row-start-2 -ml-2.5 flex flex-wrap items-center gap-1 md:col-span-1 md:col-start-2 md:row-start-1 md:ml-0"
            >
              {/* Ссылка с видом кнопки: Button с render добавил бы ссылке role="button". */}
              {roleNavigation[user.role].map(({ to, label, icon: Icon, counter: Counter }) => (
                <NavLink
                  key={to}
                  to={to}
                  className={cn(
                    buttonVariants({ variant: 'ghost' }),
                    'aria-[current=page]:bg-muted',
                  )}
                >
                  <Icon data-icon="inline-start" />
                  {label}
                  {Counter !== undefined && <Counter />}
                </NavLink>
              ))}
            </nav>
            <div className="col-start-2 row-start-1 flex items-center gap-3 md:col-start-3">
              <div className="hidden text-right text-sm leading-tight sm:block">
                <div>{user.displayName}</div>
                <div className="text-muted-foreground">{roleLabels[user.role]}</div>
              </div>
              <Button
                variant="outline"
                onClick={() => signOut.mutate()}
                disabled={signOut.isPending}
              >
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
        <main className={cn(PAGE_GRID, 'flex-1 py-6')}>
          <Outlet />
        </main>
      </div>
    </TooltipProvider>
  );
}
