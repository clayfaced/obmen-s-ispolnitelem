import type { SessionUser } from '@obmen/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOutIcon } from 'lucide-react';
import { Link, NavLink, Outlet } from 'react-router';
import { endSession, logout } from '@/shared/auth';
import { roleLabels } from '@/shared/config/roles';
import { homePathFor } from '@/shared/config/routes';
import { cn } from 'cn';
import { Button } from '@/shared/ui/button';
import { Spinner } from '@/shared/ui/spinner';
import { TooltipProvider } from '@/shared/ui/tooltip';
import { roleNavigation } from './role-navigation';

/**
 * Одна сетка для шапки и страниц (находка F29 этапа 6): одна наибольшая ширина и одни поля,
 * поэтому край шапки и край страницы совпадают. Ширина рассчитана на рабочее место оператора:
 * колонка причин, таблица и карточка с колонкой справа.
 */
const PAGE_GRID = 'mx-auto w-full max-w-screen-2xl px-4 sm:px-6';

/**
 * Пункт навигации на тёмно-синей шапке (DESIGN.md, «Шапка»): значок и подпись белым 80 %,
 * под указателем — белый 8 % и белый текст, текущий раздел — белый с подчёркиванием 3 px
 * голубой отметкой. Кольцо фокуса — голубой отметкой: синее на тёмно-синем не видно.
 */
const NAV_LINK =
  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2 type-body font-medium whitespace-nowrap text-shell-foreground/80 outline-none transition-colors hover:bg-shell-foreground/8 hover:text-shell-foreground focus-visible:ring-3 focus-visible:ring-shell-current/70 aria-[current=page]:rounded-none aria-[current=page]:text-shell-foreground aria-[current=page]:shadow-[inset_0_-3px_0_var(--color-shell-current)] [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0';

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
        <header className="bg-shell text-shell-foreground">
          <div
            className={cn(
              PAGE_GRID,
              'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2 md:min-h-14 md:grid-cols-[auto_minmax(0,1fr)_auto] md:py-0',
            )}
          >
            <Link
              to={homePathFor(user.role)}
              className="col-start-1 row-start-1 truncate rounded-sm font-semibold outline-none focus-visible:ring-3 focus-visible:ring-shell-current/70"
            >
              Обмен с исполнителем
            </Link>
            <nav
              aria-label="Разделы"
              className="col-span-2 col-start-1 row-start-2 -ml-2 flex flex-wrap items-center md:col-span-1 md:col-start-2 md:row-start-1 md:ml-0"
            >
              {/* Ссылка с видом кнопки: Button с render добавил бы ссылке role="button". */}
              {roleNavigation[user.role].map(({ to, label, icon: Icon, counter: Counter }) => (
                <NavLink key={to} to={to} className={NAV_LINK}>
                  <Icon aria-hidden />
                  {label}
                  {Counter !== undefined && <Counter />}
                </NavLink>
              ))}
            </nav>
            <div className="col-start-2 row-start-1 flex items-center gap-3 md:col-start-3">
              <div className="hidden text-right text-sm leading-tight sm:block">
                <div>{user.displayName}</div>
                <div className="text-shell-foreground/62">{roleLabels[user.role]}</div>
              </div>
              <Button
                variant="inverse"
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
