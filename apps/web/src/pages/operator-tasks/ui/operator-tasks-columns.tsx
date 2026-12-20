import type { OperatorTaskListItem, OperatorTaskSortField, TaskStatus } from '@obmen/contracts';
import { cn } from 'cn';
import { OperatorTaskLink, TaskStatusBadge, TechStateMoment } from '@/entities/task';
import {
  formatAmount,
  formatDateTime,
  formatShortDateTime,
  formatTaskNumber,
} from '@/shared/lib/format';
import { createServerColumnHelper } from '@/shared/ui/server-table';
import { textLinkVariants } from '@/shared/ui/text-link';
import { useRowLink } from './RowLinks';

/** Подпись «назад» карточки, открытой из «Всех заданий»: ссылкой номера и щелчком по строке. */
export const BACK_LABEL = 'Ко всем заданиям';

const column = createServerColumnHelper<OperatorTaskListItem>();

/**
 * Статусы, у которых больше одного технического состояния: только у них оно что-то добавляет
 * к отметке статуса (как в строке очереди). У остальных строка таблицы — в одну линию.
 */
const STATUSES_WITH_SEVERAL_STATES: ReadonlySet<TaskStatus> = new Set(['sending', 'closed']);

/**
 * Столбцы «Всех заданий». `id` сортируемого столбца — поле сортировки API: состояние
 * сортировки таблицы прямо переводится в параметр `sort`. Статус и техническое состояние
 * в одном столбце: техническое состояние второй строкой, где оно уточняет статус. Номер — ссылка
 * в карточку и точка фокуса строки ({@link NumberLink}).
 */
export const operatorTasksColumns = column.columns([
  column.accessor('number', {
    id: 'number' satisfies OperatorTaskSortField,
    header: 'Номер',
    sortDescFirst: true,
    meta: { width: 'w-24' },
    cell: ({ getValue, row }) => <NumberLink rowId={row.id} number={getValue()} />,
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
  // Фильтр «Период создания» отбирает по этой дате — она видна в строке, как в «Моих заданиях».
  // Сортировки по ней нет: номер растёт вместе с ней.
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

/**
 * Номер — ссылка в карточку и точка фокуса строки: «назад» карточки вернёт на «Все задания»
 * с теми же фильтрами и страницей.
 */
function NumberLink({ rowId, number }: { rowId: string; number: number }) {
  return (
    <OperatorTaskLink
      number={number}
      backLabel={BACK_LABEL}
      {...useRowLink(rowId)}
      className={cn(textLinkVariants(), 'font-medium tabular-nums focus-visible:ring-0')}
    >
      {formatTaskNumber(number)}
    </OperatorTaskLink>
  );
}
