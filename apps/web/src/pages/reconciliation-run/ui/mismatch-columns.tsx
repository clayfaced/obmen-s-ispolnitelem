import { type ReconciliationMismatch, WARNING_MISMATCH_CATEGORIES } from '@obmen/contracts';
import { cn } from 'cn';
import { CheckIcon, TriangleAlertIcon } from 'lucide-react';
import { formatTaskNumber } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { RowDisclosure } from '@/shared/ui/row-expansion';
import { createServerColumnHelper } from '@/shared/ui/server-table';

const column = createServerColumnHelper<ReconciliationMismatch>();

/**
 * Столбец, который на узком экране уходит в раскрытую строку. Он не исчезает из таблицы, а
 * сжимается до нуля: раскрытая строка занимает все столбцы (`colSpan`), и исчезнувшие столбцы
 * таблица создала бы заново — с долей ширины, отнятой у сути.
 */
const COLLAPSED_BELOW_MD = 'max-md:w-0 max-md:px-0 max-md:invisible';

/** «2 раза», «5 раз». */
function times(count: number): string {
  const last = count % 10;
  const lastTwo = count % 100;
  return `${count} ${last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14) ? 'раза' : 'раз'}`;
}

/** Что у исполнителя: состояние операции и, если больше одного, сколько раз она исполнена. */
export function theirsText(mismatch: ReconciliationMismatch): string {
  const { theirs } = mismatch;
  if (theirs === null) return 'операции нет';
  return theirs.executionCount !== null && theirs.executionCount > 1
    ? `${theirs.stateLabel} ${times(theirs.executionCount)}`
    : theirs.stateLabel;
}

/**
 * Столбцы несовпадений запуска. Первый — кнопка раскрытия с номером задания: Enter и щелчок по
 * строке открывают несовпадение целиком (вариант C этапа 6). Суть — с риска, критические
 * отмечены, предупреждение о двойной выплате — знаком и жирным, как суть риска в строке очереди.
 * Во «Всех несовпадениях» под сутью — категория второй строкой, как причина под получателем
 * в «Все» очереди; выбрана одна категория — её называет рельса. На узком экране обе стороны
 * уходят в раскрытую строку.
 */
export function mismatchColumns(showCategory: boolean) {
  return column.columns([
    column.accessor('taskNumber', {
      id: 'task',
      header: 'Задание',
      enableSorting: false,
      meta: { width: 'w-32 sm:w-36' },
      cell: ({ row }) => (
        <RowDisclosure rowId={row.id}>
          {row.original.taskNumber === null ? (
            <span className="text-muted-foreground">нет задания</span>
          ) : (
            <span className="font-medium">{formatTaskNumber(row.original.taskNumber)}</span>
          )}
        </RowDisclosure>
      ),
    }),
    column.accessor('summary', {
      id: 'summary',
      header: 'Суть',
      enableSorting: false,
      cell: ({ row }) => {
        const mismatch = row.original;
        // Разобранное — тише: в очереди его уже нет, решение принято.
        const resolved = mismatch.record?.resolution != null;
        const warning = WARNING_MISMATCH_CATEGORIES.includes(mismatch.category);
        return (
          <span className="flex flex-col gap-0.5 whitespace-normal">
            <span
              className={cn(
                'line-clamp-2',
                resolved ? 'text-muted-foreground' : warning && 'font-medium',
              )}
            >
              {resolved && (
                <>
                  <CheckIcon className="mr-1 inline size-4 align-text-bottom" aria-hidden />
                  <span className="sr-only">Разобрано. </span>
                </>
              )}
              {mismatch.critical && (
                <Badge
                  variant={resolved ? 'outline' : 'destructive'}
                  className="mr-1.5 align-text-bottom"
                >
                  Критично
                </Badge>
              )}
              {/* Сводка начинается с риска: знак (янтарный, как в рельсе) только привлекает внимание. */}
              {warning && (
                <TriangleAlertIcon
                  className="mr-1 inline size-4 align-text-bottom text-warning"
                  aria-hidden
                />
              )}
              {mismatch.summary}
            </span>
            {showCategory && (
              <span className="type-table-secondary text-muted-foreground">
                {mismatch.categoryLabel}
              </span>
            )}
          </span>
        );
      },
    }),
    column.accessor((mismatch) => mismatch.ours?.statusLabel ?? null, {
      id: 'ours',
      header: 'У нас',
      enableSorting: false,
      meta: { width: 'w-44', className: COLLAPSED_BELOW_MD },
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
      meta: { width: 'w-44', className: COLLAPSED_BELOW_MD },
      cell: ({ row, getValue }) => (
        <span
          className={cn('block truncate', row.original.theirs === null && 'text-muted-foreground')}
        >
          {getValue()}
        </span>
      ),
    }),
  ]);
}
