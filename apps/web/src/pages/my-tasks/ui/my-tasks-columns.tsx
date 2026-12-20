import type { InitiatorTaskListItem, InitiatorTaskSortField } from '@obmen/contracts';
import { TriangleAlertIcon } from 'lucide-react';
import { Link } from 'react-router';
import { CreateCorrectedLink, TaskStatusBadge } from '@/entities/task';
import { initiatorTaskPath } from '@/shared/config/routes';
import {
  formatAmount,
  formatDateTime,
  formatShortDateTime,
  formatTaskNumber,
} from '@/shared/lib/format';
import { IconHint } from '@/shared/ui/icon-hint';
import { createServerColumnHelper } from '@/shared/ui/server-table';

const column = createServerColumnHelper<InitiatorTaskListItem>();

/** Столбец виден с ширины `md`; уже — его значение показывает столбец номера стопкой. */
const WIDE_ONLY = 'hidden md:table-cell';

/**
 * Столбцы «Моих заданий». `id` сортируемого столбца — поле сортировки API: состояние
 * сортировки таблицы прямо переводится в параметр `sort`. На узком экране остаётся один
 * столбец: номер, статус, сумма и получатель стопкой, без обрезки.
 */
export const myTasksColumns = column.columns([
  column.accessor('number', {
    id: 'number' satisfies InitiatorTaskSortField,
    header: 'Номер',
    sortDescFirst: true,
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
          <TaskStatus task={row.original} />
          <span className="tabular-nums">{formatAmount(row.original.amountKopecks)}</span>
          <span className="text-muted-foreground">{row.original.recipient.name}</span>
        </div>
      </div>
    ),
  }),
  column.accessor((task) => task.recipient.name, {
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
    id: 'amount' satisfies InitiatorTaskSortField,
    header: 'Сумма',
    sortDescFirst: true,
    meta: { align: 'end', width: 'w-36', className: WIDE_ONLY },
    cell: ({ getValue }) => formatAmount(getValue()),
  }),
  column.accessor('status', {
    id: 'status' satisfies InitiatorTaskSortField,
    header: 'Статус',
    meta: { width: 'w-72', className: WIDE_ONLY },
    cell: ({ row }) => <TaskStatus task={row.original} />,
  }),
  // Фильтр «Период создания» отбирает по этой дате — она видна в строке (F46). Сортировки по ней
  // нет: номер растёт вместе с ней, сортировка по номеру даёт тот же порядок.
  column.accessor('createdAt', {
    id: 'createdAt',
    header: 'Создано',
    enableSorting: false,
    meta: { width: 'w-40', className: 'hidden lg:table-cell' },
    cell: ({ getValue }) => <ShortDateTime iso={getValue()} />,
  }),
  column.accessor('updatedAt', {
    id: 'updatedAt' satisfies InitiatorTaskSortField,
    header: 'Изменено',
    sortDescFirst: true,
    meta: { width: 'w-40', className: 'hidden lg:table-cell' },
    cell: ({ getValue }) => <ShortDateTime iso={getValue()} />,
  }),
]);

function ShortDateTime({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={formatDateTime(iso)}>
      {formatShortDateTime(iso)}
    </time>
  );
}

/**
 * Статус строки и то, что к нему относится: у «Закрыто без подтверждения» — значок
 * предупреждения с подсказкой, у задания, которое ждёт действия, — «Создать исправленное».
 * Ссылка в строке не открывает карточку: `onRowClick` пропускает ссылки.
 */
function TaskStatus({ task }: { task: InitiatorTaskListItem }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <TaskStatusBadge status={task.status} />
      {task.warning !== null && (
        <IconHint
          icon={TriangleAlertIcon}
          label="Предупреждение"
          hint={task.warning}
          className="text-warning"
        />
      )}
      {task.actionRequired && <CreateCorrectedLink number={task.number} />}
    </span>
  );
}
