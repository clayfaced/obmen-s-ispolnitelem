import type { ReconciliationMismatch } from '@obmen/contracts';
import { cn } from 'cn';
import { ChevronRightIcon } from 'lucide-react';
import { createContext, use } from 'react';
import { formatTaskNumber } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { createServerColumnHelper } from '@/shared/ui/server-table';

const column = createServerColumnHelper<ReconciliationMismatch>();

/** Кольцо фокуса кнопки раскрытия: строка таблицы рамку не рисует. */
const DISCLOSURE =
  'inline-flex items-center gap-1.5 rounded-sm text-left tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-foreground';

/** Какое несовпадение раскрыто и как раскрыть другое: общее для кнопок раскрытия всех строк. */
interface Expansion {
  openId: string | null;
  toggle: (mismatch: ReconciliationMismatch) => void;
  /** Идентификатор блока подробностей строки — для `aria-controls`. */
  detailsIdOf: (mismatch: ReconciliationMismatch) => string;
}

/**
 * Раскрытие приходит в ячейки через контекст, а не в столбцы: столбцы не меняются, кнопка
 * раскрытия не пересоздаётся при щелчке, и фокус остаётся на ней (как в журнале действий).
 */
export const ExpansionContext = createContext<Expansion>({
  openId: null,
  toggle: () => undefined,
  detailsIdOf: () => '',
});

function DisclosureButton({ mismatch }: { mismatch: ReconciliationMismatch }) {
  const { openId, toggle, detailsIdOf } = use(ExpansionContext);
  const open = mismatch.id === openId;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={open ? detailsIdOf(mismatch) : undefined}
      onClick={() => toggle(mismatch)}
      className={DISCLOSURE}
    >
      <ChevronRightIcon
        className={cn(
          'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
          open && 'rotate-90',
        )}
        aria-hidden
      />
      {mismatch.taskNumber === null ? (
        <span className="text-muted-foreground">нет задания</span>
      ) : (
        <span className="font-medium">{formatTaskNumber(mismatch.taskNumber)}</span>
      )}
    </button>
  );
}

/** Что у исполнителя: состояние операции и, если больше одного, число исполнений. */
export function theirsText(mismatch: ReconciliationMismatch): string {
  const { theirs } = mismatch;
  if (theirs === null) return 'операции нет';
  const executions =
    theirs.executionCount !== null && theirs.executionCount > 1
      ? ` · исполнений: ${theirs.executionCount}`
      : '';
  return theirs.stateLabel + executions;
}

/**
 * Столбцы несовпадений запуска. Первый — кнопка раскрытия с номером задания: Enter и щелчок по
 * строке открывают несовпадение целиком (вариант C этапа 6). Суть — с риска, критические
 * отмечены. На узком экране категория и обе стороны уходят в раскрытую строку.
 */
export const mismatchColumns = column.columns([
  column.accessor('taskNumber', {
    id: 'task',
    header: 'Задание',
    enableSorting: false,
    meta: { width: 'w-32 sm:w-36' },
    cell: ({ row }) => <DisclosureButton mismatch={row.original} />,
  }),
  column.accessor('summary', {
    id: 'summary',
    header: 'Суть',
    enableSorting: false,
    cell: ({ row }) => {
      const mismatch = row.original;
      return (
        <span className="line-clamp-2 whitespace-normal">
          {mismatch.critical && (
            <Badge variant="destructive" className="mr-1.5 align-text-bottom">
              Критично
            </Badge>
          )}
          {mismatch.summary}
        </span>
      );
    },
  }),
  column.accessor('categoryLabel', {
    id: 'category',
    header: 'Категория',
    enableSorting: false,
    meta: { width: 'w-60', className: 'max-lg:hidden' },
    cell: ({ getValue }) => <span className="line-clamp-2 whitespace-normal">{getValue()}</span>,
  }),
  column.accessor((mismatch) => mismatch.ours?.statusLabel ?? null, {
    id: 'ours',
    header: 'У нас',
    enableSorting: false,
    meta: { width: 'w-44', className: 'max-md:hidden' },
    cell: ({ getValue }) => {
      const label = getValue();
      return label === null ? (
        <span className="text-muted-foreground">задания нет</span>
      ) : (
        <span className="block truncate">{label}</span>
      );
    },
  }),
  column.accessor(theirsText, {
    id: 'theirs',
    header: 'У исполнителя',
    enableSorting: false,
    meta: { width: 'w-44', className: 'max-md:hidden' },
    cell: ({ row, getValue }) => (
      <span
        className={cn('block truncate', row.original.theirs === null && 'text-muted-foreground')}
      >
        {getValue()}
      </span>
    ),
  }),
]);
