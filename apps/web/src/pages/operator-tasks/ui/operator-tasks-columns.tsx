import type { OperatorTaskListItem, OperatorTaskSortField } from '@obmen/contracts';
import { Link } from 'react-router';
import { TaskStatusBadge } from '@/entities/task';
import { operatorTaskPath } from '@/shared/config/routes';
import {
  formatAmount,
  formatDateTime,
  formatMoment,
  formatShortDateTime,
  formatTaskNumber,
} from '@/shared/lib/format';
import { createServerColumnHelper } from '@/shared/ui/server-table';

const column = createServerColumnHelper<OperatorTaskListItem>();

/**
 * Столбцы «Всех заданий». `id` сортируемого столбца — поле сортировки API: состояние
 * сортировки таблицы прямо переводится в параметр `sort`. Статус и техническое состояние
 * в одном столбце: техническое состояние уточняет статус.
 */
export const operatorTasksColumns = column.columns([
  column.accessor('number', {
    id: 'number' satisfies OperatorTaskSortField,
    header: 'Номер',
    sortDescFirst: true,
    meta: { width: 'w-28' },
    cell: ({ getValue }) => (
      <Link
        to={operatorTaskPath(getValue())}
        className="font-medium underline-offset-4 hover:underline"
      >
        {formatTaskNumber(getValue())}
      </Link>
    ),
  }),
  column.accessor((task) => task.initiator.name, {
    id: 'initiator',
    header: 'Инициатор',
    enableSorting: false,
    meta: { width: 'w-40' },
    cell: ({ getValue }) => (
      <span className="block truncate" title={getValue()}>
        {getValue()}
      </span>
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
    id: 'amount' satisfies OperatorTaskSortField,
    header: 'Сумма',
    sortDescFirst: true,
    meta: { align: 'end', width: 'w-36' },
    cell: ({ getValue }) => formatAmount(getValue()),
  }),
  column.accessor('status', {
    id: 'status' satisfies OperatorTaskSortField,
    header: 'Статус',
    meta: { width: 'w-64' },
    cell: ({ row }) => {
      const task = row.original;
      return (
        <span className="flex flex-col items-start gap-1">
          <TaskStatusBadge status={task.status} label={task.statusLabel} />
          <span className="text-xs whitespace-normal text-muted-foreground">
            {task.techStateLabel} ·{' '}
            <time dateTime={task.techStateSince} title={formatDateTime(task.techStateSince)}>
              с {formatMoment(task.techStateSince)}
            </time>
          </span>
        </span>
      );
    },
  }),
  column.accessor('updatedAt', {
    id: 'updatedAt' satisfies OperatorTaskSortField,
    header: 'Изменено',
    sortDescFirst: true,
    meta: { width: 'w-44' },
    cell: ({ getValue }) => (
      <time dateTime={getValue()} title={formatDateTime(getValue())}>
        {formatShortDateTime(getValue())}
      </time>
    ),
  }),
]);
