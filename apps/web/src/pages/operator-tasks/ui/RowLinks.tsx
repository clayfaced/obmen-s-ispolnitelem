import { cn } from 'cn';
import {
  type ComponentProps,
  createContext,
  type KeyboardEvent,
  type ReactNode,
  use,
  useState,
} from 'react';
import { Link, useLocation } from 'react-router';
import { backToState } from '@/shared/lib/back-to';

/** Подпись «назад» карточки, открытой из «Всех заданий» (F53). */
export const BACK_LABEL = 'Ко всем заданиям';

const ROW_LINK = '[data-row-link]';

interface RowLinksState {
  /** Строка, чья ссылка — остановка Tab таблицы. */
  tabbableId: string | null;
  select: (rowId: string) => void;
}

const RowLinksContext = createContext<RowLinksState>({ tabbableId: null, select: () => {} });

/**
 * Строки таблицы с клавиатуры по образцу очереди (вариант C этапа 6, F16): у таблицы одна
 * остановка Tab — ссылка {@link RowLink} выбранной строки; ↑/↓ и j/k, Home/End выбирают строку,
 * Enter открывает карточку переходом по ссылке. Строка со ссылкой в фокусе — подсветкой и полосой
 * у первой ячейки, как строка в фокусе у `Table`. Обёртка — лист таблицы с обводкой.
 */
export function RowLinks({
  rowIds,
  className,
  children,
}: {
  /** Строки на экране по порядку. */
  rowIds: readonly string[];
  className?: string;
  children: ReactNode;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  // Выбранной строки больше нет (другая страница, опрос) — остановка Tab у первой строки.
  const tabbableId =
    selected !== null && rowIds.includes(selected) ? selected : (rowIds[0] ?? null);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const { target } = event;
    if (!(target instanceof HTMLElement) || !target.matches(ROW_LINK)) return;
    const links = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW_LINK)];
    const index = links.indexOf(target);
    const focusAt = (next: number) => {
      event.preventDefault();
      links[Math.max(0, Math.min(next, links.length - 1))]?.focus();
    };
    switch (event.key) {
      case 'ArrowDown':
      case 'j':
        focusAt(index + 1);
        return;
      case 'ArrowUp':
      case 'k':
        focusAt(index - 1);
        return;
      case 'Home':
        focusAt(0);
        return;
      case 'End':
        focusAt(links.length - 1);
        return;
    }
  };

  return (
    <RowLinksContext value={{ tabbableId, select: setSelected }}>
      <div
        onKeyDown={onKeyDown}
        className={cn(
          'rounded-lg border',
          '[&_tr:has([data-row-link]:focus-visible)]:bg-muted',
          '[&_tr:has([data-row-link]:focus-visible)>td:first-child]:shadow-[inset_3px_0_0_var(--color-foreground)]',
          className,
        )}
      >
        {children}
      </div>
    </RowLinksContext>
  );
}

/**
 * Ссылка строки в карточку: точка фокуса строки в {@link RowLinks}. «Назад» карточки вернёт
 * на «Все задания» с теми же фильтрами и страницей.
 */
export function RowLink({
  rowId,
  className,
  ...props
}: Omit<ComponentProps<typeof Link>, 'state'> & { rowId: string }) {
  const { tabbableId, select } = use(RowLinksContext);
  const location = useLocation();
  return (
    <Link
      data-row-link
      state={backToState(location, BACK_LABEL)}
      tabIndex={rowId === tabbableId ? 0 : -1}
      onFocus={() => select(rowId)}
      // Фокус видно по строке: подсветка и полоса слева.
      className={cn('underline-offset-4 outline-none hover:underline', className)}
      {...props}
    />
  );
}
