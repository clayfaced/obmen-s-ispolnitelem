import { cn } from 'cn';
import { ChevronRightIcon } from 'lucide-react';
import { createContext, type ReactNode, use, useCallback, useId, useMemo, useState } from 'react';

/** Раскрытие строк таблицы: раскрыта одна строка или ни одной. */
export interface RowExpansion {
  /** Идентификатор раскрытой строки (`getRowId` таблицы); `null` — ни одной. */
  openId: string | null;
  /** Раскрыть строку, а раскрытую — свернуть. */
  toggle: (id: string) => void;
  collapse: () => void;
  /** Идентификатор блока подробностей строки — для `aria-controls`. */
  detailsIdOf: (id: string) => string;
}

interface RowExpansionOptions {
  /** Строка, раскрытая при открытии страницы. */
  initialId?: string | null;
  /**
   * Чему принадлежит раскрытие, например параметрам запроса списка: при другом значении
   * строка свёрнута. Вернулись к прежнему — она снова раскрыта.
   */
  scope?: string;
  /** Что сбросить, когда оператор раскрывает или сворачивает строку. */
  onToggle?: () => void;
}

/**
 * Состояние раскрытия строк для `ServerTable` (свойство `expansion`) и кнопок
 * {@link RowDisclosure} в её ячейках.
 */
export function useRowExpansion({
  initialId = null,
  scope,
  onToggle,
}: RowExpansionOptions = {}): RowExpansion {
  const [open, setOpen] = useState(() => (initialId === null ? null : { id: initialId, scope }));
  const openId = open !== null && open.scope === scope ? open.id : null;
  const prefix = useId();

  const toggle = useCallback(
    (id: string) => {
      onToggle?.();
      setOpen((current) =>
        current !== null && current.scope === scope && current.id === id ? null : { id, scope },
      );
    },
    [scope, onToggle],
  );

  return useMemo(
    () => ({
      openId,
      toggle,
      collapse: () => setOpen(null),
      detailsIdOf: (id: string) => `${prefix}-${id}`,
    }),
    [openId, toggle, prefix],
  );
}

const NO_EXPANSION: RowExpansion = {
  openId: null,
  toggle: () => undefined,
  collapse: () => undefined,
  detailsIdOf: () => '',
};

/**
 * Раскрытие приходит в ячейки через контекст, а не в столбцы: столбцы не меняются при
 * раскрытии, кнопка не создаётся заново, и фокус после Enter остаётся на ней.
 */
export const RowExpansionContext = createContext<RowExpansion>(NO_EXPANSION);

/** Кольцо фокуса кнопки раскрытия: строка таблицы рамку не рисует. */
const DISCLOSURE =
  'inline-flex items-center gap-1.5 rounded-sm text-left tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-foreground';

/**
 * Кнопка раскрытия строки в первой ячейке: стрелка и подпись строки (время, номер). Enter
 * и щелчок раскрывают строку целиком под ней (вариант C этапа 6).
 */
export function RowDisclosure({ rowId, children }: { rowId: string; children: ReactNode }) {
  const { openId, toggle, detailsIdOf } = use(RowExpansionContext);
  const expanded = rowId === openId;
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls={expanded ? detailsIdOf(rowId) : undefined}
      onClick={() => toggle(rowId)}
      className={DISCLOSURE}
    >
      <ChevronRightIcon
        className={cn(
          'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
          expanded && 'rotate-90',
        )}
        aria-hidden
      />
      {children}
    </button>
  );
}
