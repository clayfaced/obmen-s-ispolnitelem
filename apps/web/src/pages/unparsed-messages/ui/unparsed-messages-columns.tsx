import type { UnparsedMessage } from '@obmen/contracts';
import { cn } from 'cn';
import { ChevronRightIcon } from 'lucide-react';
import { Link } from 'react-router';
import { operatorTaskPath } from '@/shared/config/routes';
import { formatEventTime, formatPreciseDateTime, formatTaskNumber } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { createServerColumnHelper } from '@/shared/ui/server-table';

const column = createServerColumnHelper<UnparsedMessage>();

/** Кольцо фокуса кнопки раскрытия: строка таблицы рамку не рисует. */
const DISCLOSURE =
  'inline-flex items-center gap-1.5 rounded-sm text-left tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-foreground';

interface ColumnsOptions {
  /** Раскрыта ли строка сообщения. */
  isExpanded: (message: UnparsedMessage) => boolean;
  onToggle: (message: UnparsedMessage) => void;
  /** Идентификатор блока подробностей строки — для `aria-controls`. */
  detailsIdOf: (message: UnparsedMessage) => string;
  /** Столбец разбора: в «Не разобраны» он всегда пуст. */
  showResolution: boolean;
}

/**
 * Столбцы списка неразобранных сообщений. Сортировки нет: новые всегда первыми. Время прихода —
 * кнопка раскрытия строки: Enter и щелчок открывают текст целиком и разбор (вариант C
 * этапа 6 «Разбор на месте»).
 */
export function unparsedMessagesColumns({
  isExpanded,
  onToggle,
  detailsIdOf,
  showResolution,
}: ColumnsOptions) {
  return column.columns([
    column.accessor('receivedAt', {
      id: 'receivedAt',
      header: 'Пришло',
      enableSorting: false,
      meta: { width: 'w-44' },
      cell: ({ row }) => {
        const message = row.original;
        const open = isExpanded(message);
        return (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? detailsIdOf(message) : undefined}
            onClick={() => onToggle(message)}
            className={DISCLOSURE}
          >
            <ChevronRightIcon
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
                open && 'rotate-90',
              )}
              aria-hidden
            />
            <time dateTime={message.receivedAt} title={formatPreciseDateTime(message.receivedAt)}>
              {formatEventTime(message.receivedAt)}
            </time>
          </button>
        );
      },
    }),
    column.accessor('sourceLabel', {
      id: 'source',
      header: 'Источник',
      enableSorting: false,
      meta: { width: 'w-52', className: 'max-lg:hidden' },
      cell: ({ row }) => (
        <span className="flex flex-col items-start gap-1 whitespace-normal">
          {row.original.sourceLabel}
          {row.original.parseResult === 'unknown_key' && (
            <Badge variant="outline">Незнакомый ключ</Badge>
          )}
        </span>
      ),
    }),
    column.accessor('taskNumber', {
      id: 'task',
      header: 'Задание',
      enableSorting: false,
      meta: { width: 'w-24' },
      cell: ({ getValue }) => {
        const number = getValue();
        return number === null ? (
          <span className="text-muted-foreground">
            <span aria-hidden>—</span>
            <span className="sr-only">нет задания</span>
          </span>
        ) : (
          <Link
            to={operatorTaskPath(number)}
            className="font-medium underline-offset-4 hover:underline"
          >
            {formatTaskNumber(number)}
          </Link>
        );
      },
    }),
    column.accessor('body', {
      id: 'body',
      header: 'Текст',
      enableSorting: false,
      // На телефоне текст виден только в раскрытой строке: столбцу не хватает ширины.
      meta: { className: 'max-sm:hidden' },
      cell: ({ getValue }) => {
        const body = getValue();
        return body === '' ? (
          <span className="text-muted-foreground">пусто</span>
        ) : (
          <code className="line-clamp-2 font-mono text-xs break-all whitespace-normal">{body}</code>
        );
      },
    }),
    ...(showResolution
      ? [
          column.accessor('resolution', {
            id: 'resolution',
            header: 'Разбор',
            enableSorting: false,
            meta: { width: 'w-60', className: 'max-md:hidden' },
            cell: ({ getValue }) => {
              const resolution = getValue();
              if (resolution === null) return <Badge variant="outline">Не разобрано</Badge>;
              return (
                <span className="flex flex-col gap-0.5 whitespace-normal">
                  <span>
                    {resolution.by.name}
                    <span className="text-muted-foreground">
                      {' · '}
                      <time dateTime={resolution.at} title={formatPreciseDateTime(resolution.at)}>
                        {formatEventTime(resolution.at)}
                      </time>
                    </span>
                  </span>
                  <span
                    className="truncate text-xs text-muted-foreground"
                    title={resolution.comment}
                  >
                    {resolution.comment}
                  </span>
                </span>
              );
            },
          }),
        ]
      : []),
  ]);
}
