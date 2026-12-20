import type { CompletionReportRow } from '@obmen/contracts';
import { cn } from 'cn';
import { Link } from 'react-router';
import { initiatorTaskPath } from '@/shared/config/routes';
import {
  formatAmount,
  formatDateTime,
  formatShortDateTime,
  formatTaskNumber,
} from '@/shared/lib/format';
import { createServerColumnHelper } from '@/shared/ui/server-table';

const column = createServerColumnHelper<CompletionReportRow>();

/** Столбец виден с ширины `md`; уже — его значение показывает столбец номера стопкой. */
const WIDE_ONLY = 'hidden md:table-cell';

/** Время исполнения: коротко, полностью — в подсказке браузера. */
function ExecutedAt({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={formatDateTime(iso)}>
      {formatShortDateTime(iso)}
    </time>
  );
}

/**
 * Столбцы отчёта о выполнении. Порядок строк задаёт API (по времени исполнения), поэтому
 * сортировки по столбцам нет. На узком экране остаётся один столбец: номер, сумма, получатель,
 * документ и время стопкой.
 */
export const reportColumns = column.columns([
  column.accessor('number', {
    header: 'Номер',
    enableSorting: false,
    meta: { width: 'md:w-28' },
    cell: ({ row }) => (
      <div className="flex flex-col items-start gap-1">
        <Link
          to={initiatorTaskPath(row.original.number)}
          className="font-medium tabular-nums underline-offset-4 hover:underline"
        >
          {formatTaskNumber(row.original.number)}
        </Link>
        <div className="flex flex-col items-start gap-1 whitespace-normal md:hidden">
          <span className="tabular-nums">{formatAmount(row.original.amountKopecks)}</span>
          <span className="text-muted-foreground">{row.original.recipient.name}</span>
          <span>{row.original.paymentDocument}</span>
          <ExecutedAt iso={row.original.executedAt} />
        </div>
      </div>
    ),
  }),
  column.accessor((row) => row.recipient.name, {
    id: 'recipient',
    header: 'Получатель',
    enableSorting: false,
    meta: { className: WIDE_ONLY },
    cell: ({ getValue }) => (
      <span className="block truncate" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  column.accessor('amountKopecks', {
    header: 'Сумма',
    enableSorting: false,
    meta: { align: 'end', width: 'w-40', className: WIDE_ONLY },
    cell: ({ getValue }) => formatAmount(getValue()),
  }),
  column.accessor('paymentDocument', {
    header: 'Платёжный документ',
    enableSorting: false,
    // Отступ слева: номер документа не сливается с суммой, выровненной по правому краю.
    meta: { width: 'w-56', className: cn(WIDE_ONLY, 'pl-8') },
    cell: ({ getValue }) => (
      <span className="block truncate tabular-nums" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  column.accessor('executedAt', {
    header: 'Время исполнения',
    enableSorting: false,
    meta: { width: 'w-48', className: WIDE_ONLY },
    cell: ({ getValue }) => <ExecutedAt iso={getValue()} />,
  }),
]);
