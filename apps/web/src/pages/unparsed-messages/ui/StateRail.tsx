import type { UnparsedMessageState } from '@obmen/contracts';
import { LayersIcon, type LucideIcon, MailCheckIcon, MailWarningIcon } from 'lucide-react';
import { routes } from '@/shared/config/routes';
import { CategoryRail, RailItem } from '@/shared/ui/category-rail';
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
    <CategoryRail label="Фильтр сообщений">
      {STATES.map(({ state, label, icon: Icon }) => (
        <RailItem
          key={state}
          icon={<Icon aria-hidden />}
          label={label}
          // Число есть только у «Не разобраны»: его дают счётчики навигации.
          count={state === 'unresolved' ? unresolved : undefined}
          to={routes.operator.unparsedMessages + searchWithState(search, state)}
          active={search.state === state}
        />
      ))}
    </CategoryRail>
  );
}
