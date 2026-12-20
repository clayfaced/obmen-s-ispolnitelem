import type { AuditEntry } from '@obmen/contracts';
import { cn } from 'cn';
import {
  actorName,
  formatEventTime,
  formatPreciseDateTime,
  formatTextParts,
} from '@/shared/lib/format';
import { RowDisclosure } from '@/shared/ui/row-expansion';
import { createServerColumnHelper } from '@/shared/ui/server-table';
import { AuditObjectRef } from './AuditObjectRef';

const column = createServerColumnHelper<AuditEntry>();

/**
 * Столбцы журнала действий. Сортировки нет: новые записи всегда первыми. Время — кнопка
 * раскрытия строки: Enter и щелчок открывают запись целиком (вариант C этапа 6). На узком
 * экране автор переходит в столбец действия, объект и причина — в раскрытую строку.
 */
export const journalColumns = column.columns([
  column.accessor('at', {
    id: 'at',
    header: 'Время',
    enableSorting: false,
    meta: { width: 'w-28 sm:w-44' },
    cell: ({ row }) => (
      <RowDisclosure rowId={row.id}>
        <time
          dateTime={row.original.at}
          title={formatPreciseDateTime(row.original.at)}
          className="max-sm:whitespace-normal"
        >
          {formatEventTime(row.original.at)}
        </time>
      </RowDisclosure>
    ),
  }),
  column.accessor('actor', {
    id: 'actor',
    header: 'Автор',
    enableSorting: false,
    meta: { width: 'w-40', className: 'max-sm:hidden' },
    cell: ({ getValue }) => {
      const actor = getValue();
      return (
        <span className={cn('block truncate', actor === null && 'text-muted-foreground')}>
          {actorName(actor)}
        </span>
      );
    },
  }),
  column.accessor('text', {
    id: 'text',
    header: 'Действие',
    enableSorting: false,
    cell: ({ row }) => {
      const entry = row.original;
      return (
        <span className="line-clamp-2 whitespace-normal">
          <span className="text-muted-foreground sm:hidden">{actorName(entry.actor)}: </span>
          {formatTextParts(entry.text)}
        </span>
      );
    },
  }),
  column.accessor('object', {
    id: 'object',
    header: 'Объект',
    enableSorting: false,
    meta: { width: 'w-36', className: 'max-md:hidden' },
    cell: ({ row }) => <AuditObjectRef entry={row.original} />,
  }),
  column.accessor('reason', {
    id: 'reason',
    header: 'Причина или комментарий',
    enableSorting: false,
    meta: { width: 'w-64', className: 'max-lg:hidden' },
    cell: ({ getValue }) => {
      const reason = getValue();
      return reason === null ? (
        <span className="text-muted-foreground">
          <span aria-hidden>—</span>
          <span className="sr-only">нет</span>
        </span>
      ) : (
        <span className="line-clamp-2 whitespace-normal">{reason}</span>
      );
    },
  }),
]);
