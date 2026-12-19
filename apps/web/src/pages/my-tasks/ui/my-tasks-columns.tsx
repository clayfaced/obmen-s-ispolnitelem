import type { InitiatorTaskListItem, InitiatorTaskSortField } from '@obmen/contracts';
import { Link } from 'react-router';
import { TaskStatusBadge } from '@/entities/task';
import { initiatorTaskPath } from '@/shared/config/routes';
import {
  formatAmount,
  formatDateTime,
  formatShortDateTime,
  formatTaskNumber,
} from '@/shared/lib/format';
import { createServerColumnHelper } from '@/shared/ui/server-table';

const column = createServerColumnHelper<InitiatorTaskListItem>();

/**
 * Столбцы «Моих заданий». `id` сортируемого столбца — поле сортировки API: состояние
 * сортировки таблицы прямо переводится в параметр `sort`.
 */
export const myTasksColumns = column.columns([
  column.accessor('number', {
    id: 'number' satisfies InitiatorTaskSortField,
    header: 'Номер',
    sortDescFirst: true,
    meta: { width: 'w-28' },
    cell: ({ getValue }) => (
      <Link
        to={initiatorTaskPath(getValue())}
        className="font-medium underline-offset-4 hover:underline"
      >
        {formatTaskNumber(getValue())}
      </Link>
    ),
  }),
  column.accessor((task) => task.recipient.name, {
    id: 'recipient',
    header: 'Получатель',
    enableSorting: false,
    cell: ({ getValue }) => (
      <span className="block truncate" title={getValue()}>
        {getValue()}
      </span>
    ),
  }),
  column.accessor('amountKopecks', {
    id: 'amount' satisfies InitiatorTaskSortField,
    header: 'Сумма',
    sortDescFirst: true,
    meta: { align: 'end', width: 'w-40' },
    cell: ({ getValue }) => formatAmount(getValue()),
  }),
  column.accessor('status', {
    id: 'status' satisfies InitiatorTaskSortField,
    header: 'Статус',
    meta: { width: 'w-80' },
    cell: ({ row }) => (
      <span className="flex items-center gap-2">
        <TaskStatusBadge status={row.original.status} label={row.original.statusLabel} />
        {row.original.actionRequired && (
          <span className="text-xs text-destructive">требуется ваше действие</span>
        )}
      </span>
    ),
  }),
  column.accessor('updatedAt', {
    id: 'updatedAt' satisfies InitiatorTaskSortField,
    header: 'Изменено',
    sortDescFirst: true,
    meta: { width: 'w-48' },
    cell: ({ getValue }) => (
      <time dateTime={getValue()} title={formatDateTime(getValue())}>
        {formatShortDateTime(getValue())}
      </time>
    ),
  }),
]);
