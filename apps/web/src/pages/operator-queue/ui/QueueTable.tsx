import type { OpenQueueRecord, QueueReason, TaskStatus, TechState } from '@obmen/contracts';
import {
  createColumnHelper,
  createSortedRowModel,
  functionalUpdate,
  type Header,
  type OnChangeFn,
  rowSortingFeature,
  type SortingState,
  tableFeatures,
  useTable,
} from '@tanstack/react-table';
import { cn } from 'cn';
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  CircleAlertIcon,
  Loader2Icon,
  TriangleAlertIcon,
} from 'lucide-react';
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link } from 'react-router';
import { OPERATOR_ACTION_ICONS } from '@/features/operator-action';
import { QUEUE_REASON_META } from '@/entities/queue-reason';
import {
  formatAmount,
  formatDateTime,
  formatDuration,
  formatTaskNumber,
} from '@/shared/lib/format';
import { ActionButton } from '@/shared/ui/action-button';
import { Badge } from '@/shared/ui/badge';
import { buttonVariants } from '@/shared/ui/button';
import { Hint } from '@/shared/ui/hint';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/shared/ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip';
import type { QueueSort } from '../model/queue-search';
import type { QuickActions } from '../model/quick-actions';
import { rowPath } from '../model/row-path';
import type { ShownRow } from '../model/use-held-rows';

const features = tableFeatures({ rowSortingFeature, sortedRowModel: createSortedRowModel() });
const column = createColumnHelper<typeof features, ShownRow>();

/**
 * Столбцы очереди. Сортируются только «Сумма» и «В очереди», в пределах загруженных строк;
 * без сортировки — порядок очереди. Первое нажатие — большие суммы и самые долгие сверху.
 */
const columns = column.columns([
  column.display({ id: 'number', header: 'Номер' }),
  column.display({ id: 'recipient', header: 'Получатель' }),
  column.accessor((row) => row.item.task?.amountKopecks, {
    id: 'amount',
    header: 'Сумма',
    sortDescFirst: true,
    sortUndefined: 'last',
  }),
  column.display({ id: 'status', header: 'Статус' }),
  // Чем раньше строка встала в очередь, тем больше значение: «по убыванию» — самые долгие сверху.
  column.accessor((row) => -Date.parse(row.item.since), {
    id: 'age',
    header: 'В очереди',
    sortDescFirst: true,
  }),
  column.display({ id: 'action', header: 'Действие' }),
]);

/**
 * Ширина и выравнивание столбцов. Уже 1280 px «В очереди» уходит в строку причины, а таблица
 * не уже 48rem — дальше она прокручивается, и столбец получателя не схлопывается (F30).
 */
const COLUMN_CLASS: Record<string, string> = {
  number: 'w-22',
  recipient: '',
  amount: 'w-30 text-right',
  status: 'w-48',
  age: 'w-28 text-right max-xl:hidden',
  action: 'w-60',
};

/** Статусы, у которых больше одного технического состояния: только у них оно что-то добавляет. */
const STATUSES_WITH_SEVERAL_STATES: ReadonlySet<TaskStatus> = new Set(['sending', 'closed']);

/** Техническое состояние, которое и есть причина: повторять его в строке незачем (F28). */
const STATE_OF_REASON: Partial<Record<QueueReason, TechState>> = {
  slow_delivery: 'awaiting_attempt',
  no_result: 'awaiting_result',
  format_error: 'stopped_format_error',
};

interface QueueTableProps {
  /** Строки после фильтра причины и поиска, в порядке очереди. */
  rows: ShownRow[];
  label: string;
  /** «Все»: у строки видна её причина. */
  showReason: boolean;
  sort: QueueSort | null;
  onSortChange: (sort: QueueSort | null) => void;
  /** «Сейчас» для «сколько в очереди»: момент получения данных. */
  now: number;
  /** Строка, на которой стоит фокус, когда оператор вернулся из карточки. */
  initialActiveKey: string | null;
  /** Открыть карточку задания строки. */
  onOpen: (row: ShownRow) => void;
  /** Перед переходом по ссылке номера: запомнить прокрутку. */
  onLeave: () => void;
  linkState: (row: ShownRow) => unknown;
  /** Указатель над таблицей и ушёл с неё: строки не прыгают, пока он над ней. */
  onHold: () => void;
  onRelease: () => void;
  quickActions: QuickActions;
}

/**
 * Таблица очереди (вариант C этапа 6). У строк одна остановка Tab: ↑/↓ и j/k выбирают строку,
 * Enter открывает карточку (F16), щелчок по строке — тоже. У выбранной строки по Tab доступны
 * ещё время в очереди (точный момент — в подсказке) и быстрое действие. Пока указатель над
 * таблицей, строки не исчезают и не сдвигаются (F7).
 */
export function QueueTable({
  rows,
  label,
  showReason,
  sort,
  onSortChange,
  now,
  initialActiveKey,
  onOpen,
  onLeave,
  linkState,
  onHold,
  onRelease,
  quickActions,
}: QueueTableProps) {
  const sorting = useMemo<SortingState>(
    () => (sort === null ? [] : [{ id: sort.field, desc: sort.desc }]),
    [sort],
  );
  const onSortingChange: OnChangeFn<SortingState> = (updater) => {
    const [next] = functionalUpdate(updater, sorting);
    onSortChange(
      next === undefined ? null : { field: next.id as QueueSort['field'], desc: next.desc },
    );
  };
  const table = useTable({
    features,
    columns,
    data: rows,
    getRowId: (row) => row.key,
    state: { sorting },
    onSortingChange,
    enableMultiSort: false,
  });
  const shown = table.getRowModel().rows.map((row) => row.original);

  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const keyboard = useRowKeyboard(bodyRef, shown, initialActiveKey, onOpen);
  const descriptionPrefix = useId();
  const captionId = useId();

  return (
    <div onPointerEnter={onHold} onPointerLeave={onRelease} className="rounded-lg border">
      <Table aria-label={label} aria-describedby={captionId} className="min-w-[48rem] table-fixed">
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id} className="bg-muted/40 hover:bg-muted/40">
              {group.headers.map((header) => (
                <TableHead
                  key={header.id}
                  aria-sort={ariaSort(header)}
                  className={cn('text-xs text-muted-foreground', COLUMN_CLASS[header.column.id])}
                >
                  {header.column.id === 'action' ? (
                    <span className="sr-only">Действие или риск</span>
                  ) : header.column.getCanSort() ? (
                    <SortButton header={header} />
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
          onKeyDown={keyboard.onKeyDown}
          onFocus={keyboard.onFocus}
          onBlur={keyboard.onBlur}
        >
          {shown.map((row, index) => {
            const active = index === keyboard.activeIndex;
            const descriptionId = `${descriptionPrefix}-${index}`;
            return (
              <TableRow
                key={row.key}
                ref={(element) => keyboard.register(row.key, element)}
                tabIndex={active ? 0 : -1}
                aria-describedby={row.item.records.length > 0 ? descriptionId : undefined}
                data-departed={row.departed || undefined}
                onFocus={(event) => keyboard.onRowFocus(event, row.key, index)}
                onClick={(event) => {
                  if (isOwnClick(event)) onOpen(row);
                }}
                className={cn(
                  // Рамка у строки таблицы не рисуется: выбранная строка — фоном и полосой слева.
                  'group/row align-top outline-none focus-visible:bg-muted',
                  rowPath(row) !== null && 'cursor-pointer',
                  row.departed && 'text-muted-foreground opacity-60',
                )}
              >
                <TableCell className="py-2.5 font-medium tabular-nums group-focus-visible/row:shadow-[inset_3px_0_0_var(--color-foreground)]">
                  <NumberCell row={row} linkState={linkState} onLeave={onLeave} />
                </TableCell>
                <TableCell className="py-2.5 whitespace-normal">
                  <RecipientCell row={row} showReason={showReason} now={now} active={active} />
                </TableCell>
                <TableCell className="py-2.5 text-right tabular-nums">
                  {row.item.task !== null && formatAmount(row.item.task.amountKopecks)}
                </TableCell>
                <TableCell className="py-2.5 whitespace-normal">
                  <StatusCell row={row} />
                </TableCell>
                <TableCell className="py-2.5 text-right whitespace-nowrap tabular-nums max-xl:hidden">
                  <QueueAge since={row.item.since} now={now} focusable={active} />
                </TableCell>
                <TableCell className="py-2 whitespace-normal">
                  {row.item.records.length > 0 ? (
                    <RiskSummary
                      records={row.item.records}
                      descriptionId={descriptionId}
                      forceOpen={keyboard.tipFor === row.key}
                      onDismiss={keyboard.dismissTip}
                    />
                  ) : (
                    <QuickActionCell row={row} quickActions={quickActions} focusable={active} />
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      <p id={captionId} hidden>
        Стрелки вверх и вниз или J и K — выбор строки, Enter — открыть карточку задания, а у
        расхождения без задания — запуск сверки.
      </p>
    </div>
  );
}

/**
 * Номер задания — ссылка в карточку. У расхождения без задания — «нет задания», ссылкой к его
 * разбору на странице запуска сверки.
 */
function NumberCell({
  row,
  linkState,
  onLeave,
}: {
  row: ShownRow;
  linkState: (row: ShownRow) => unknown;
  onLeave: () => void;
}) {
  const path = rowPath(row);
  const { task } = row.item;
  const label = task === null ? 'нет задания' : formatTaskNumber(task.number);
  if (path === null) {
    return <span className="text-xs font-normal text-muted-foreground">{label}</span>;
  }
  return (
    <Link
      to={path}
      state={linkState(row)}
      tabIndex={-1}
      onClick={onLeave}
      className={cn(
        'underline-offset-4 hover:underline',
        task === null && 'text-xs font-normal text-muted-foreground',
      )}
    >
      {label}
    </Link>
  );
}

/** Получатель (или ключ операции у расхождения без задания), под ним — причина в «Все». */
function RecipientCell({
  row,
  showReason,
  now,
  active,
}: {
  row: ShownRow;
  showReason: boolean;
  now: number;
  /** Строка выбрана: её «в очереди» — в порядке Tab. */
  active: boolean;
}) {
  const { task, operationKey } = row.item;
  const ReasonIcon = QUEUE_REASON_META[row.reason].icon;
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {task !== null ? (
        <span className="truncate" title={task.recipient.name}>
          {task.recipient.name}
        </span>
      ) : (
        <span className="font-mono text-xs break-all" title="Ключ операции">
          {operationKey}
        </span>
      )}
      <span className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        {showReason && (
          <span className="inline-flex items-center gap-1.5">
            <ReasonIcon className="size-3.5 shrink-0" aria-hidden />
            {row.reasonLabel}
          </span>
        )}
        <span className="tabular-nums xl:hidden">
          {showReason && '· '}
          <QueueAge since={row.item.since} now={now} focusable={active} />
        </span>
      </span>
      {row.departed && <span className="sr-only">Ушло из очереди</span>}
    </div>
  );
}

const STATUS_DOT: Record<TaskStatus, string> = {
  sending: 'border border-muted-foreground',
  accepted: 'border border-muted-foreground',
  done: 'bg-success',
  rejected: 'bg-destructive',
  closed: 'bg-muted-foreground',
};

/**
 * Статус тише причины: точка и подпись, а не яркая отметка — зелёное «Выполнено» не должно
 * перебивать риск в той же строке (F6). Техническое состояние — только если добавляет новое (F28).
 */
function StatusCell({ row }: { row: ShownRow }) {
  const { task } = row.item;
  if (task === null) return null;
  const showTechState =
    STATUSES_WITH_SEVERAL_STATES.has(task.status) && STATE_OF_REASON[row.reason] !== task.techState;
  return (
    <div className="flex flex-col gap-0.5">
      <span className="inline-flex items-center gap-1.5">
        <span className={cn('size-2 shrink-0 rounded-full', STATUS_DOT[task.status])} aria-hidden />
        {task.statusLabel}
      </span>
      {showTechState && (
        <span className="pl-3.5 text-xs text-muted-foreground">{task.techStateLabel}</span>
      )}
    </div>
  );
}

/**
 * Сколько строка в очереди; точный момент — в подсказке. У выбранной строки время — в порядке
 * Tab, как и её быстрое действие: подсказка открывается и с клавиатуры.
 */
function QueueAge({ since, now, focusable }: { since: string; now: number; focusable: boolean }) {
  return (
    <Hint hint={`В очереди с ${formatDateTime(since)}`}>
      <time
        dateTime={since}
        tabIndex={focusable ? 0 : -1}
        className="rounded-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-foreground"
      >
        {formatDuration(since, now)}
      </time>
    </Hint>
  );
}

/**
 * Суть риска на месте кнопки у причин, которые снимает оператор (F2, F26): сводка с самого
 * риска, громче статуса. Полное описание — в подсказке при наведении и, когда строка в фокусе
 * с клавиатуры, сразу; для экранного диктора — описанием строки.
 */
function RiskSummary({
  records,
  descriptionId,
  forceOpen,
  onDismiss,
}: {
  records: OpenQueueRecord[];
  descriptionId: string;
  forceOpen: boolean;
  onDismiss: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  const descriptions = records.map((record) => record.description).join(' ');
  return (
    <>
      <Tooltip
        open={hovered || forceOpen}
        onOpenChange={(open) => {
          setHovered(open);
          if (!open) onDismiss();
        }}
      >
        <TooltipTrigger
          render={
            <ul className="flex flex-col gap-1">
              {records.map((record) => (
                <li key={record.id} className="flex items-start gap-1.5 font-medium">
                  <TriangleAlertIcon
                    className="mt-0.5 size-4 shrink-0 text-destructive"
                    aria-hidden
                  />
                  {/* Риск — в начале сводки, поэтому обрезается только хвост факта (F2). */}
                  <span className="line-clamp-2 min-w-0">
                    {record.critical && (
                      <Badge variant="destructive" className="mr-1.5 align-text-bottom">
                        Критично
                      </Badge>
                    )}
                    {record.summary}
                  </span>
                </li>
              ))}
            </ul>
          }
        />
        <TooltipContent side="left" className="max-w-sm">
          {descriptions}
        </TooltipContent>
      </Tooltip>
      <span id={descriptionId} hidden>
        {descriptions}
      </span>
    </>
  );
}

/**
 * Быстрое действие у причин, которые уходят сами (F9, F27): лёгкая кнопка с доступностью
 * от API. Рисуется, только когда у действия есть маршрут. Итог — второй строкой на несколько
 * секунд (F8), и у строки, которая уже ушла из очереди: кнопки у неё нет, итог остаётся.
 */
function QuickActionCell({
  row,
  quickActions,
  focusable,
}: {
  row: ShownRow;
  quickActions: QuickActions;
  focusable: boolean;
}) {
  const { quickAction, task } = row.item;
  if (quickAction === null || task === null) return null;
  if (quickAction.action !== 'retry_now' && quickAction.action !== 'query_state') return null;
  const run = quickActions.run[quickAction.action];
  if (run === undefined) return null;
  const state = quickActions.stateOf(task.number);
  const pending = state?.phase === 'pending';
  const Icon = pending ? Loader2Icon : OPERATOR_ACTION_ICONS[quickAction.action];
  return (
    <div className="flex flex-col items-start gap-0.5">
      {!row.departed && (
        <ActionButton
          variant="ghost"
          size="sm"
          unavailableReason={quickAction.reason}
          tabIndex={focusable ? 0 : -1}
          aria-busy={pending || undefined}
          onClick={() => run(task)}
        >
          <Icon data-icon="inline-start" className={cn(pending && 'animate-spin')} aria-hidden />
          {quickAction.label}
        </ActionButton>
      )}
      {state?.phase === 'outcome' && (
        // Диктор слышит итог из живой области страницы; здесь — для глаз.
        <span
          aria-hidden
          className={cn(
            'flex items-start gap-1 px-2.5 text-xs transition-opacity duration-200 ease-out starting:opacity-0',
            state.ok ? 'text-muted-foreground' : 'text-destructive',
          )}
        >
          {state.ok ? (
            <CheckIcon className="mt-px size-3.5 shrink-0" />
          ) : (
            <CircleAlertIcon className="mt-px size-3.5 shrink-0" />
          )}
          <span className="line-clamp-3">{state.text}</span>
        </span>
      )}
    </div>
  );
}

function SortButton({ header }: { header: Header<typeof features, ShownRow, unknown> }) {
  const sorted = header.column.getIsSorted();
  const end = header.column.id === 'amount' || header.column.id === 'age';
  const Icon =
    sorted === 'asc' ? ArrowUpIcon : sorted === 'desc' ? ArrowDownIcon : ChevronsUpDownIcon;
  return (
    <button
      type="button"
      onClick={header.column.getToggleSortingHandler()}
      className={cn(
        buttonVariants({ variant: 'ghost', size: 'sm' }),
        'text-xs text-muted-foreground',
        end ? '-mr-2.5 flex-row-reverse' : '-ml-2.5',
      )}
    >
      {header.column.columnDef.header as string}
      <Icon className={cn(sorted === false && 'opacity-60')} aria-hidden />
    </button>
  );
}

function ariaSort(header: Header<typeof features, ShownRow, unknown>) {
  const sorted = header.column.getIsSorted();
  if (sorted === 'asc') return 'ascending';
  if (sorted === 'desc') return 'descending';
  return undefined;
}

/** Щелчок по самой строке: не по ссылке или кнопке в ней и не выделение текста. */
function isOwnClick(event: MouseEvent<HTMLElement>): boolean {
  if (event.target instanceof Element && event.target.closest('a, button') !== null) return false;
  return (window.getSelection()?.toString() ?? '') === '';
}

/**
 * Клавиатура таблицы: фокус — на выбранной строке, ↑/↓, j/k, Home/End
 * выбирают строку, Enter открывает карточку. Если выбранная строка ушла из очереди, фокус
 * переходит на строку, вставшую на её место.
 */
function useRowKeyboard(
  bodyRef: RefObject<HTMLTableSectionElement | null>,
  rows: readonly ShownRow[],
  initialKey: string | null,
  onOpen: (row: ShownRow) => void,
) {
  const [active, setActive] = useState<{ key: string | null; index: number }>({
    key: initialKey,
    index: 0,
  });
  const [tipFor, setTipFor] = useState<string | null>(null);
  const rowElements = useRef(new Map<string, HTMLTableRowElement>());
  const focusInside = useRef(false);

  const found = active.key === null ? -1 : rows.findIndex((row) => row.key === active.key);
  const activeIndex = found !== -1 ? found : Math.min(active.index, rows.length - 1);
  const activeKey = rows[activeIndex]?.key ?? null;

  // Выбранная строка исчезла, пока фокус был в таблице: фокус — на строку на её месте.
  useEffect(() => {
    const body = bodyRef.current;
    if (!focusInside.current || body === null || activeKey === null) return;
    if (!body.contains(document.activeElement)) rowElements.current.get(activeKey)?.focus();
  }, [bodyRef, activeKey]);

  // Возврат из карточки: фокус — на строку задания, из которого вернулись.
  useEffect(() => {
    if (initialKey === null) return;
    rowElements.current.get(initialKey)?.focus({ preventScroll: true });
  }, [initialKey]);

  const focusAt = (index: number) => {
    const row = rows[Math.max(0, Math.min(index, rows.length - 1))];
    if (row === undefined) return;
    rowElements.current.get(row.key)?.focus();
  };

  const register = (key: string, element: HTMLTableRowElement | null) => {
    if (element === null) rowElements.current.delete(key);
    else rowElements.current.set(key, element);
  };

  const onRowFocus = (event: FocusEvent<HTMLTableRowElement>, key: string, index: number) => {
    setActive({ key, index });
    // Фокус ушёл внутрь строки — на время или кнопку: у них своя подсказка.
    const onRow = event.target === event.currentTarget;
    setTipFor(onRow && event.currentTarget.matches(':focus-visible') ? key : null);
  };

  const onFocus = () => {
    focusInside.current = true;
  };

  const onBlur = (event: FocusEvent<HTMLTableSectionElement>) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    setTipFor(null);
    const left = event.target;
    // Строку убрали из таблицы вместе с фокусом — это не уход фокуса из таблицы.
    queueMicrotask(() => {
      if (left.isConnected) focusInside.current = false;
    });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const onRow = event.target instanceof HTMLTableRowElement;
    switch (event.key) {
      case 'ArrowDown':
      case 'j':
        event.preventDefault();
        focusAt(activeIndex + 1);
        return;
      case 'ArrowUp':
      case 'k':
        event.preventDefault();
        focusAt(activeIndex - 1);
        return;
      case 'Home':
        event.preventDefault();
        focusAt(0);
        return;
      case 'End':
        event.preventDefault();
        focusAt(rows.length - 1);
        return;
      case 'Enter': {
        const row = rows[activeIndex];
        if (!onRow || row === undefined || rowPath(row) === null) return;
        event.preventDefault();
        onOpen(row);
        return;
      }
      case 'Escape':
        setTipFor(null);
        return;
    }
  };

  const dismissTip = () => setTipFor(null);

  return { activeIndex, tipFor, dismissTip, register, onRowFocus, onFocus, onBlur, onKeyDown };
}
