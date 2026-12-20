import type { OperatorTaskListItem, OperatorTaskSortField, TaskStatus } from '@obmen/contracts';
import { TaskStatusBadge, TechStateMoment } from '@/entities/task';
import { operatorTaskPath } from '@/shared/config/routes';
import {
  formatAmount,
  formatDateTime,
  formatShortDateTime,
  formatTaskNumber,
} from '@/shared/lib/format';
import { createServerColumnHelper } from '@/shared/ui/server-table';
import { RowLink } from './RowLinks';

const column = createServerColumnHelper<OperatorTaskListItem>();

/**
 * Статусы, у которых больше одного технического состояния: только у них оно что-то добавляет
 * к отметке статуса (F28, как в строке очереди). У остальных строка таблицы — в одну линию.
 */
const STATUSES_WITH_SEVERAL_STATES: ReadonlySet<TaskStatus> = new Set(['sending', 'closed']);

/**
 * Столбцы «Всех заданий». `id` сортируемого столбца — поле сортировки API: состояние
 * сортировки таблицы прямо переводится в параметр `sort`. Статус и техническое состояние
 * в одном столбце: техническое состояние второй строкой, где оно уточняет статус. Номер — ссылка
 * и точка фокуса строки ({@link RowLink}).
 */
export const operatorTasksColumns = column.columns([
  column.accessor('number', {
    id: 'number' satisfies OperatorTaskSortField,
    header: 'Номер',
    sortDescFirst: true,
    meta: { width: 'w-24' },
    cell: ({ getValue, row }) => (
      <RowLink rowId={row.id} to={operatorTaskPath(getValue())} className="font-medium">
        {formatTaskNumber(getValue())}
      </RowLink>
    ),
  }),
  column.accessor((task) => task.initiator.name, {
    id: 'initiator',
    header: 'Инициатор',
    enableSorting: false,
    meta: { width: 'w-40', className: 'hidden lg:table-cell' },
    cell: ({ getValue }) => (
      <span className="block break-words whitespace-normal">{getValue()}</span>
    ),
  }),
  column.accessor((task) => task.recipient.name, {
    id: 'recipient',
    header: 'Получатель',
    enableSorting: false,
    cell: ({ getValue }) => (
      <span className="block break-words whitespace-normal">{getValue()}</span>
    ),
  }),
  column.accessor('amountKopecks', {
    id: 'amount' satisfies OperatorTaskSortField,
    header: 'Сумма',
    sortDescFirst: true,
    meta: { align: 'end', width: 'w-32' },
    cell: ({ getValue }) => formatAmount(getValue()),
  }),
  column.accessor('status', {
    id: 'status' satisfies OperatorTaskSortField,
    header: 'Статус',
    meta: { width: 'w-72' },
    cell: ({ row }) => {
      const task = row.original;
      return (
        <span className="flex flex-col items-start gap-0.5">
          <TaskStatusBadge status={task.status} />
          {STATUSES_WITH_SEVERAL_STATES.has(task.status) && (
            <span className="type-table-secondary whitespace-normal text-muted-foreground">
              {task.techStateLabel} ·{' '}
              <TechStateMoment state={task.techState} since={task.techStateSince} />
            </span>
          )}
        </span>
      );
    },
  }),
  // Фильтр «Период создания» отбирает по этой дате — она видна в строке, как в «Моих заданиях»
  // (F46). Сортировки по ней нет: номер растёт вместе с ней.
  column.accessor('createdAt', {
    id: 'createdAt',
    header: 'Создано',
    enableSorting: false,
    meta: { width: 'w-40', className: 'hidden xl:table-cell' },
    cell: ({ getValue }) => <ShortDateTime iso={getValue()} />,
  }),
  column.accessor('updatedAt', {
    id: 'updatedAt' satisfies OperatorTaskSortField,
    header: 'Изменено',
    sortDescFirst: true,
    meta: { width: 'w-40', className: 'hidden md:table-cell' },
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
