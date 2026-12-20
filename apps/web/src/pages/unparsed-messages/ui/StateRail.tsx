import type { UnparsedMessageState } from '@obmen/contracts';
import { cn } from 'cn';
import { LayersIcon, type LucideIcon, MailCheckIcon, MailWarningIcon } from 'lucide-react';
import { Link } from 'react-router';
import { routes } from '@/shared/config/routes';
import { searchWithState, type UnparsedMessagesSearch } from '../model/unparsed-messages-search';

const STATES: ReadonlyArray<{ state: UnparsedMessageState; label: string; icon: LucideIcon }> = [
  { state: 'unresolved', label: 'Не разобраны', icon: MailWarningIcon },
  { state: 'resolved', label: 'Разобраны', icon: MailCheckIcon },
  { state: 'all', label: 'Все', icon: LayersIcon },
];

/**
 * Фильтр колонкой слева, как причины очереди (вариант C этапа 6): «Не разобраны» с числом
 * из счётчиков навигации, «Разобраны», «Все». Уже 1280 px колонка становится строкой над
 * таблицей. Фильтр — ссылка: он лежит в адресе, «назад» возвращает прежний.
 */
export function StateRail({
  search,
  unresolved,
}: {
  search: UnparsedMessagesSearch;
  /** Сколько не разобрано; пока счётчиков нет — `undefined`. */
  unresolved: number | undefined;
}) {
  return (
    <nav
      aria-label="Фильтр сообщений"
      className="flex flex-wrap items-center gap-1 text-sm xl:flex-col xl:items-stretch xl:gap-0.5"
    >
      {STATES.map(({ state, label, icon: Icon }) => {
        const active = search.state === state;
        return (
          <Link
            key={state}
            to={routes.operator.unparsedMessages + searchWithState(search, state)}
            aria-current={active ? 'true' : undefined}
            className={cn(
              'flex items-center gap-2 rounded-md px-2 py-1.5 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-foreground',
              active ? 'bg-muted font-medium' : 'hover:bg-muted/60',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
            <span className="ml-auto pl-1 tabular-nums">
              {state === 'unresolved' ? (unresolved ?? '') : ''}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
