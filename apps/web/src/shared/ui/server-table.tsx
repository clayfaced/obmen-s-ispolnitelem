import { formatSort, PAGE_SIZES, type PageSize, parseSort } from '@obmen/contracts';
import {
  createTableHook,
  functionalUpdate,
  metaHelper,
  type OnChangeFn,
  type PaginationState,
  type ReactTable,
  type RowData,
  rowPaginationFeature,
  rowSortingFeature,
  type SortingState,
  tableFeatures,
} from '@tanstack/react-table';
import { cn } from 'cn';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
} from 'lucide-react';
import {
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { NavigateOptions } from 'react-router';
import type { ListPages, ListPaging } from '@/shared/lib/list-search';
import { Button, buttonVariants } from '@/shared/ui/button';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/ui/select';
import {
  ROW_DISCLOSURE,
  type RowExpansion,
  RowExpansionContext,
  RowRovingContext,
} from '@/shared/ui/row-expansion';
import { Skeleton } from '@/shared/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table';

/** Оформление столбца: числа выравниваются по правому краю. */
export interface ServerColumnMeta {
  align?: 'start' | 'end';
  /**
   * Ширина столбца классом Tailwind, например `w-28`. Таблица с постоянной раскладкой:
   * ширины не прыгают при смене страницы или сортировки. Столбцы без ширины делят остаток.
   */
  width?: string;
  /**
   * Классы и заголовка, и ячеек столбца — например, `hidden md:table-cell`: на узком экране
   * столбец скрыт, его значение показывает другой столбец.
   */
  className?: string;
}

/**
 * Таблица списка, который страницы, сортировку и фильтры выполняет на сервере (ADR-0026):
 * TanStack Table v9 без готового оформления в режиме `manual*`. Данные — одна страница ответа
 * API, общее число строк — `rowCount`. Сортировка всегда по одному столбцу и не снимается.
 * Фильтры живут вне таблицы — панелью над ней и в адресе страницы.
 */
const serverTable = createTableHook({
  features: tableFeatures({
    rowSortingFeature,
    rowPaginationFeature,
    columnMeta: metaHelper<ServerColumnMeta>(),
  }),
  manualSorting: true,
  manualPagination: true,
  enableMultiSort: false,
  enableSortingRemoval: false,
});

export type ServerTableFeatures = typeof serverTable.appFeatures;
export type ServerTableInstance<TData extends RowData> = ReactTable<ServerTableFeatures, TData>;

/** Помощник столбцов: `const column = createServerColumnHelper<Строка>()`, затем `column.columns([...])`. */
export const createServerColumnHelper = serverTable.createAppColumnHelper;

/**
 * Таблица списка. Состояние `sorting` и `pagination` передаётся снаружи (из адреса страницы)
 * вместе с `onSortingChange` и `onPaginationChange`; `data` — строки текущей страницы, без новой
 * пустой копии на каждый рендер.
 */
export const useServerTable = serverTable.useAppTable;

/**
 * Страницы таблицы ↔ поля `page`, `size` состояния страницы в адресе — для списка без выбора
 * сортировки: результат передаётся в {@link useServerTable}. Если строк стало меньше и страницы
 * из адреса больше нет, список переходит на последнюю. `total` — общее число строк из ответа
 * API, пока ответа нет — `undefined`.
 */
export function useServerTablePages(
  { page, size }: ListPages,
  update: (change: Partial<ListPages>, options?: NavigateOptions) => void,
  total: number | undefined,
) {
  const pagination = useMemo<PaginationState>(
    () => ({ pageIndex: page - 1, pageSize: size }),
    [page, size],
  );

  useEffect(() => {
    if (total === undefined || total === 0) return;
    const lastPage = Math.ceil(total / size);
    if (page > lastPage) update({ page: lastPage }, { replace: true });
  }, [total, page, size, update]);

  const onPaginationChange: OnChangeFn<PaginationState> = (updater) => {
    const next = functionalUpdate(updater, pagination);
    update({ page: next.pageIndex + 1, size: next.pageSize as PageSize });
  };

  return { state: { sorting: NO_SORTING, pagination }, onPaginationChange };
}

const NO_SORTING: SortingState = [];

/**
 * Сортировка и страницы таблицы ↔ поля `sort`, `page`, `size` состояния страницы в адресе:
 * результат передаётся в {@link useServerTable}. Смена сортировки возвращает на первую страницу.
 * Страницы — как у {@link useServerTablePages}.
 */
export function useServerTablePaging<Field extends string>(
  paging: ListPaging<Field>,
  update: (change: Partial<ListPaging<Field>>, options?: NavigateOptions) => void,
  total: number | undefined,
) {
  const { sort } = paging;
  const sorting = useMemo<SortingState>(() => {
    const { field, desc } = parseSort(sort);
    return [{ id: field, desc }];
  }, [sort]);
  const pages = useServerTablePages(paging, update, total);

  const onSortingChange: OnChangeFn<SortingState> = (updater) => {
    const [next] = functionalUpdate(updater, sorting);
    if (next === undefined) return;
    update({ sort: formatSort(next.id as Field, next.desc), page: 1 });
  };

  return {
    state: { sorting, pagination: pages.state.pagination },
    onSortingChange,
    onPaginationChange: pages.onPaginationChange,
  };
}

interface ServerTableProps<TData extends RowData> {
  table: ServerTableInstance<TData>;
  /** Подпись таблицы для чтения с экрана. */
  label: string;
  /** Первая загрузка: вместо строк — заготовки. */
  loading: boolean;
  /** Показаны прежние строки, пока загружаются новые по изменённым параметрам. */
  pending: boolean;
  /** Что показать, когда строк нет. */
  empty: ReactNode;
  /**
   * Щелчок по строке, кроме ссылок и кнопок внутри неё: например, переход в карточку.
   * У таблицы с раскрытием по умолчанию раскрывает строку.
   */
  onRowClick?: (row: TData) => void;
  /**
   * Раскрытие строк (`useRowExpansion`): кнопку раскрытия рисует столбец страницы
   * (`RowDisclosure`), подробности раскрытой строки — {@link renderDetails}.
   */
  expansion?: RowExpansion;
  /** Подробности раскрытой строки на всю ширину таблицы, строкой под ней. */
  renderDetails?: (row: TData) => ReactNode;
}

const SKELETON_ROWS = 5;

/** Разметка таблицы: заголовки с сортировкой, строки, заготовки и пустое состояние. */
export function ServerTable<TData extends RowData>({
  table,
  label,
  loading,
  pending,
  empty,
  onRowClick,
  expansion,
  renderDetails,
}: ServerTableProps<TData>) {
  const columns = table.getAllLeafColumns();
  const rows = table.getRowModel().rows;
  const headerRow = useRef<HTMLTableRowElement>(null);
  const span = useVisibleColumnCount(headerRow, columns.length);
  const roving = useRowRoving(rows.map((row) => row.id));
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  useActiveRowControls(bodyRef, expansion === undefined ? undefined : roving.tabbableId);
  const clickRow =
    onRowClick ??
    (expansion === undefined ? undefined : (_: TData, rowId: string) => expansion.toggle(rowId));

  const view = (
    <Table aria-label={label} aria-busy={loading || pending} className="table-fixed">
      <TableHeader>
        {table.getHeaderGroups().map((group, index, groups) => (
          <TableRow
            key={group.id}
            ref={index === groups.length - 1 ? headerRow : undefined}
            className="hover:bg-transparent"
          >
            {group.headers.map((header) => (
              <TableHead
                key={header.id}
                aria-sort={ariaSort(header.column.getIsSorted())}
                className={cn(
                  header.column.columnDef.meta?.width,
                  header.column.columnDef.meta?.className,
                  alignOf(header.column.columnDef.meta) === 'end' && 'text-right',
                )}
              >
                {header.isPlaceholder ? null : header.column.getCanSort() ? (
                  <SortButton
                    sorted={header.column.getIsSorted()}
                    end={alignOf(header.column.columnDef.meta) === 'end'}
                    onClick={header.column.getToggleSortingHandler()}
                  >
                    <table.FlexRender header={header} />
                  </SortButton>
                ) : (
                  <table.FlexRender header={header} />
                )}
              </TableHead>
            ))}
          </TableRow>
        ))}
      </TableHeader>
      <TableBody
        ref={bodyRef}
        className={cn('transition-opacity duration-200', pending && 'opacity-60')}
        onKeyDown={expansion === undefined ? undefined : moveBetweenDisclosures}
      >
        {loading ? (
          Array.from({ length: SKELETON_ROWS }, (_, index) => (
            <TableRow key={index} className="hover:bg-transparent">
              {columns.map((column) => (
                <TableCell key={column.id} className={column.columnDef.meta?.className}>
                  <Skeleton className="h-5 w-full" />
                </TableCell>
              ))}
            </TableRow>
          ))
        ) : rows.length === 0 ? (
          <TableRow className="hover:bg-transparent">
            <TableCell colSpan={span} className="whitespace-normal">
              {empty}
            </TableCell>
          </TableRow>
        ) : (
          rows.map((row) => {
            const details =
              expansion?.openId === row.id ? (renderDetails?.(row.original) ?? null) : null;
            return (
              <Fragment key={row.id}>
                <TableRow
                  data-row-id={row.id}
                  data-expanded={details !== null || undefined}
                  className={cn(
                    clickRow !== undefined && 'cursor-pointer',
                    details !== null && 'border-b-0',
                  )}
                  onClick={
                    clickRow === undefined
                      ? undefined
                      : (event) => {
                          if (isOwnClick(event)) clickRow(row.original, row.id);
                        }
                  }
                >
                  {row.getAllCells().map((cell) => (
                    <TableCell
                      key={cell.id}
                      className={cn(
                        cell.column.columnDef.meta?.className,
                        alignOf(cell.column.columnDef.meta) === 'end' && 'text-right tabular-nums',
                      )}
                    >
                      <table.FlexRender cell={cell} />
                    </TableCell>
                  ))}
                </TableRow>
                {details !== null && expansion !== undefined && (
                  <TableRow className="bg-muted hover:bg-muted">
                    <TableCell
                      id={expansion.detailsIdOf(row.id)}
                      colSpan={span}
                      className="whitespace-normal"
                    >
                      {details}
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })
        )}
      </TableBody>
    </Table>
  );
  return expansion === undefined ? (
    view
  ) : (
    <RowExpansionContext value={expansion}>
      <RowRovingContext value={roving}>{view}</RowRovingContext>
    </RowExpansionContext>
  );
}

/**
 * Сколько столбцов видно сейчас. Часть столбцов на узком экране скрыта классами
 * (`hidden md:table-cell`), а раскрытая и пустая строки занимают всю ширину (`colSpan`).
 * Если `colSpan` больше видимых столбцов, таблица создаёт недостающие заново, и в постоянной
 * раскладке они отнимают ширину у видимых: основной столбец сжимается. Поэтому `colSpan` —
 * по видимым заголовкам; пересчёт — когда меняется ширина таблицы (смена ширины экрана).
 */
function useVisibleColumnCount(
  headerRow: RefObject<HTMLTableRowElement | null>,
  total: number,
): number {
  const [count, setCount] = useState(total);
  useLayoutEffect(() => {
    const row = headerRow.current;
    if (row === null) return;
    const measure = () => {
      const visible = [...row.cells].filter(
        (cell) => getComputedStyle(cell).display !== 'none',
      ).length;
      setCount(visible === 0 ? total : visible);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row.closest('table') ?? row);
    return () => observer.disconnect();
  }, [headerRow, total]);
  return count;
}

/**
 * Одна остановка Tab у таблицы с раскрытием строк, как у очереди и «Всех заданий»: в порядке Tab
 * только кнопка раскрытия выбранной строки (по умолчанию первой). Выбранная — та, на которой
 * был фокус; если её больше нет на странице — снова первая.
 */
function useRowRoving(rowIds: readonly string[]) {
  const [selected, setSelected] = useState<string | null>(null);
  const tabbableId =
    selected !== null && rowIds.includes(selected) ? selected : (rowIds[0] ?? null);
  return useMemo(() => ({ tabbableId, select: setSelected }), [tabbableId]);
}

/**
 * Ссылки и кнопки в ячейках строк (номер задания, объект записи) — в порядке Tab только у выбранной
 * строки, как время и быстрое действие у очереди: иначе у таблицы снова по остановке на строку.
 * В раскрытой строке подробностей всё остаётся в порядке Tab. `tabbableId` `undefined` — таблица
 * без раскрытия, ничего не трогаем.
 */
function useActiveRowControls(
  body: RefObject<HTMLTableSectionElement | null>,
  tabbableId: string | null | undefined,
) {
  useLayoutEffect(() => {
    if (tabbableId === undefined || body.current === null) return;
    for (const row of body.current.querySelectorAll<HTMLElement>('tr[data-row-id]')) {
      const active = row.dataset.rowId === tabbableId;
      for (const control of row.querySelectorAll<HTMLElement>(ROW_CONTROLS)) {
        control.tabIndex = active ? 0 : -1;
      }
    }
  });
}

/** Ссылки и кнопки строки, кроме кнопки раскрытия: у неё своя остановка. */
const ROW_CONTROLS = `a[href], button:not(${ROW_DISCLOSURE})`;

/** ↑/↓ и j/k, Home/End — между кнопками раскрытия строк; Enter раскрывает сама кнопка. */
function moveBetweenDisclosures(event: KeyboardEvent<HTMLTableSectionElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const { target } = event;
  if (!(target instanceof HTMLElement) || !target.matches(ROW_DISCLOSURE)) return;
  const toggles = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW_DISCLOSURE)];
  const index = toggles.indexOf(target);
  const focusAt = (next: number) => {
    event.preventDefault();
    toggles[Math.max(0, Math.min(next, toggles.length - 1))]?.focus();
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
      focusAt(toggles.length - 1);
      return;
  }
}

function alignOf(meta: ServerColumnMeta | undefined): 'start' | 'end' {
  return meta?.align ?? 'start';
}

/** Направление сортировки столбца, как его отдаёт TanStack Table: `false` — не сортирован. */
type SortDirection = false | 'asc' | 'desc';

/** `aria-sort` заголовка столбца. */
export function ariaSort(sorted: SortDirection) {
  if (sorted === 'asc') return 'ascending';
  if (sorted === 'desc') return 'descending';
  return undefined;
}

/** Щелчок по самой строке: не по ссылке или кнопке в ней и не выделение текста. */
export function isOwnClick(event: MouseEvent<HTMLElement>): boolean {
  if (event.target instanceof Element && event.target.closest('a, button') !== null) return false;
  return (window.getSelection()?.toString() ?? '') === '';
}

/**
 * Кнопка сортировки в заголовке столбца: подпись и стрелка направления. У столбца,
 * выровненного по правому краю (`end`), стрелка слева от подписи.
 */
export function SortButton({
  sorted,
  end,
  onClick,
  className,
  children,
}: {
  sorted: SortDirection;
  end: boolean;
  onClick: ((event: unknown) => void) | undefined;
  className?: string;
  children: ReactNode;
}) {
  const Icon =
    sorted === 'asc' ? ArrowUpIcon : sorted === 'desc' ? ArrowDownIcon : ChevronsUpDownIcon;
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        buttonVariants({ variant: 'ghost', size: 'sm' }),
        // Подпись — как заголовок столбца: 13/500 приглушёнными чернилами; у сортированного — чернилами.
        sorted === false ? 'text-muted-foreground hover:text-foreground' : 'text-foreground',
        end ? '-mr-2.5 flex-row-reverse' : '-ml-2.5',
        className,
      )}
    >
      {children}
      <Icon className={cn(sorted === false && 'opacity-60')} aria-hidden />
    </button>
  );
}

const PAGE_SIZE_ITEMS = PAGE_SIZES.map((size) => ({ value: size, label: String(size) }));

/** Под таблицей: «1–25 из 134», выбор строк на странице, переход по страницам. */
export function ServerTablePagination<TData extends RowData>({
  table,
  total,
}: {
  table: ServerTableInstance<TData>;
  total: number;
}) {
  const { pageIndex, pageSize } = table.state.pagination;
  const first = total === 0 ? 0 : pageIndex * pageSize + 1;
  const last = Math.min(total, (pageIndex + 1) * pageSize);
  const pageCount = Math.max(1, table.getPageCount());
  const sizeLabelId = useId();

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-sm">
      <span className="text-muted-foreground tabular-nums">
        {first}–{last} из {total}
      </span>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-center gap-2">
          <span id={sizeLabelId} className="text-muted-foreground">
            Строк на странице
          </span>
          <Select
            items={PAGE_SIZE_ITEMS}
            value={pageSize as PageSize}
            onValueChange={(size) => {
              if (size !== null) table.setPageSize(size);
            }}
          >
            <SelectTrigger size="sm" aria-labelledby={sizeLabelId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {PAGE_SIZE_ITEMS.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <span className="tabular-nums">
            Страница {pageIndex + 1} из {pageCount}
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Предыдущая страница"
            disabled={!table.getCanPreviousPage()}
            onClick={() => table.previousPage()}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="Следующая страница"
            disabled={!table.getCanNextPage()}
            onClick={() => table.nextPage()}
          >
            <ChevronRightIcon />
          </Button>
        </div>
      </div>
    </div>
  );
}
