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
 * раскрытия строки: Enter и щелчок открывают запись целиком (вариант C этапа 6). Причина или
 * комментарий — второй строкой под действием, а не своим столбцом: у большинства записей (это
 * действия Системы) её нет, и столбец был прочерками. Причину, которая уже есть в самом тексте
 * («… Причина: «…»»), второй раз не пишем (F40). На узком экране автор переходит в столбец
 * действия, объект — в раскрытую строку.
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
      const text = formatTextParts(entry.text);
      const reason = entry.reason !== null && !text.includes(entry.reason) ? entry.reason : null;
      return (
        <span className="flex flex-col whitespace-normal">
          <span className="line-clamp-2">
            <span className="text-muted-foreground sm:hidden">{actorName(entry.actor)}: </span>
            {text}
          </span>
          {reason !== null && (
            <span className="type-table-secondary line-clamp-2 text-muted-foreground">
              «{reason}»
            </span>
          )}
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
]);
