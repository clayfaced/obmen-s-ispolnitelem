import { cn } from 'cn';
import { createContext, type ReactNode, use } from 'react';
import { moveRowFocus, type RowRoving, useRowRoving } from '@/shared/ui/row-roving';

const ROW_LINK = '[data-row-link]';

const RowLinksContext = createContext<RowRoving>({ tabbableId: null, select: () => {} });

/**
 * Строки таблицы с клавиатуры по образцу очереди: точка фокуса строки — ссылка, отмеченная
 * {@link useRowLink}; у таблицы одна остановка Tab — ссылка выбранной строки; ↑/↓ и j/k,
 * Home/End выбирают строку, Enter открывает её переходом по ссылке. Строка со ссылкой в фокусе —
 * подсветкой и полосой у первой ячейки, как строка в фокусе у `Table`. Обёртка — лист таблицы
 * с обводкой. Куда ведёт ссылка и что покажет «назад» — дело страницы.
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
  return (
    <RowLinksContext value={useRowRoving(rowIds)}>
      <div
        onKeyDown={(event) => moveRowFocus(event, ROW_LINK)}
        className={cn(
          'rounded-lg border',
          '[&_tr:has([data-row-link]:focus-visible)]:bg-muted',
          '[&_tr:has([data-row-link]:focus-visible)>td:first-child]:focus-stripe',
          className,
        )}
      >
        {children}
      </div>
    </RowLinksContext>
  );
}

/**
 * Свойства ссылки, которая — точка фокуса строки в {@link RowLinks}: в порядке Tab только у
 * выбранной строки, фокус выбирает строку. Фокус видно по строке, поэтому кольцо у самой ссылки
 * снимают (`focus-visible:ring-0`).
 */
export function useRowLink(rowId: string) {
  const { tabbableId, select } = use(RowLinksContext);
  return {
    'data-row-link': true,
    tabIndex: rowId === tabbableId ? 0 : -1,
    onFocus: () => select(rowId),
  };
}
