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
  /** Идентификатор кнопки раскрытия строки ({@link RowDisclosure}). */
  toggleIdOf: (id: string) => string;
  /**
   * Вернуть фокус на кнопку раскрытия строки, если строка на экране: например, после разбора
   * из раскрытой строки, когда кнопка формы, на которой был фокус, исчезла.
   */
  focusToggle: (id: string) => void;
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

  return useMemo(() => {
    const toggleIdOf = (id: string) => `${prefix}-toggle-${id}`;
    return {
      openId,
      toggle,
      collapse: () => setOpen(null),
      detailsIdOf: (id: string) => `${prefix}-${id}`,
      toggleIdOf,
      focusToggle: (id: string) => document.getElementById(toggleIdOf(id))?.focus(),
    };
  }, [openId, toggle, prefix]);
}

const NO_EXPANSION: RowExpansion = {
  openId: null,
  toggle: () => undefined,
  collapse: () => undefined,
  detailsIdOf: () => '',
  toggleIdOf: () => '',
  focusToggle: () => undefined,
};

/**
 * Раскрытие приходит в ячейки через контекст, а не в столбцы: столбцы не меняются при
 * раскрытии, кнопка не создаётся заново, и фокус после Enter остаётся на ней.
 */
export const RowExpansionContext = createContext<RowExpansion>(NO_EXPANSION);

/** Селектор кнопки раскрытия строки ({@link RowDisclosure}). */
export const ROW_DISCLOSURE = '[data-slot="row-disclosure"]';

/**
 * Какая кнопка раскрытия — единственная остановка Tab таблицы (`ServerTable`): у таблицы одна
 * остановка, строки выбираются стрелками. Без контекста каждая кнопка в порядке Tab.
 */
export const RowRovingContext = createContext<{
  tabbableId: string | null;
  select: (id: string) => void;
} | null>(null);

/**
 * Кнопка раскрытия строки в первой ячейке: стрелка и подпись строки (время, номер). Enter
 * и щелчок раскрывают строку целиком под ней (вариант C этапа 6). Своего кольца фокуса у неё
 * нет: в фокусе с клавиатуры строка получает полосу у первой ячейки (`TableCell`, по
 * `data-slot`), как строка очереди, — таблицы оператора выглядят в фокусе одинаково. Стрелка
 * поворачивается за 150 мс, при `prefers-reduced-motion` — сразу. В `ServerTable` у таблицы одна
 * остановка Tab — кнопка выбранной строки, ↑/↓ и j/k, Home/End выбирают строку, как в очереди.
 * Кнопка стоит по верхнему краю строки текста (`align-top`): у `inline-flex` со значком первым
 * базовая линия — низ значка, и время поднималось над текстом соседних ячеек.
 */
export function RowDisclosure({ rowId, children }: { rowId: string; children: ReactNode }) {
  const { openId, toggle, detailsIdOf, toggleIdOf } = use(RowExpansionContext);
  const roving = use(RowRovingContext);
  const expanded = rowId === openId;
  return (
    <button
      type="button"
      id={toggleIdOf(rowId) || undefined}
      aria-expanded={expanded}
      aria-controls={expanded ? detailsIdOf(rowId) : undefined}
      tabIndex={roving === null || roving.tabbableId === rowId ? 0 : -1}
      onFocus={() => roving?.select(rowId)}
      onClick={() => toggle(rowId)}
      data-slot="row-disclosure"
      className="inline-flex items-center gap-1.5 text-left align-top tabular-nums outline-none"
    >
      <ChevronRightIcon
        className={cn(
          'size-4 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
          expanded && 'rotate-90',
        )}
        aria-hidden
      />
      {children}
    </button>
  );
}
