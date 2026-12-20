import type { UnparsedMessage, UnparsedMessageState } from '@obmen/contracts';
import { cn } from 'cn';
import { CheckIcon } from 'lucide-react';
import { OperatorTaskLink } from '@/entities/task';
import { formatEventTime, formatPreciseDateTime, formatTaskNumber } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { FadingText } from '@/shared/ui/fading-text';
import { RowDisclosure } from '@/shared/ui/row-expansion';
import { createServerColumnHelper } from '@/shared/ui/server-table';
import { textLinkVariants } from '@/shared/ui/text-link';

const column = createServerColumnHelper<UnparsedMessage>();

/** Разобранное сообщение рядом с неразобранными — тише: его уже сняли, решение принято. */
function quiet(message: UnparsedMessage, state: UnparsedMessageState): boolean {
  return state === 'all' && message.resolution !== null;
}

/**
 * Столбцы списка неразобранных сообщений. Сортировки нет: новые всегда первыми. Время прихода —
 * кнопка раскрытия строки: Enter и щелчок открывают текст целиком и разбор. В «Разобраны»
 * и «Все» есть столбец разбора; во «Все» разобранные строки тише и с галочкой, как разобранные
 * расхождения на странице запуска сверки, — неразобранные видны с первого взгляда.
 */
export function unparsedMessagesColumns(state: UnparsedMessageState) {
  return column.columns([
    column.accessor('receivedAt', {
      id: 'receivedAt',
      header: 'Пришло',
      enableSorting: false,
      meta: { width: 'w-40' },
      cell: ({ row }) => (
        <RowDisclosure rowId={row.id}>
          <time
            dateTime={row.original.receivedAt}
            title={formatPreciseDateTime(row.original.receivedAt)}
          >
            {formatEventTime(row.original.receivedAt)}
          </time>
        </RowDisclosure>
      ),
    }),
    column.accessor('sourceLabel', {
      id: 'source',
      header: 'Источник',
      enableSorting: false,
      meta: { width: 'w-44', className: 'max-lg:hidden' },
      cell: ({ row }) => (
        <span
          className={cn(
            'flex flex-col items-start gap-1 whitespace-normal',
            quiet(row.original, state) && 'text-muted-foreground',
          )}
        >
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
          <OperatorTaskLink
            number={number}
            backLabel="К неразобранным сообщениям"
            className={textLinkVariants({ className: 'font-medium tabular-nums' })}
          >
            {formatTaskNumber(number)}
          </OperatorTaskLink>
        );
      },
    }),
    column.accessor('body', {
      id: 'body',
      header: 'Текст',
      enableSorting: false,
      // На телефоне текст виден только в раскрытой строке: столбцу не хватает ширины.
      // В строке — начало в две строки, конец не поместившегося гаснет; целиком — в раскрытой.
      meta: { className: 'max-sm:hidden' },
      cell: ({ row, getValue }) => {
        const body = getValue();
        return body === '' ? (
          <span className="text-muted-foreground">пусто</span>
        ) : (
          <FadingText
            as="code"
            lines={2}
            className={cn(
              'type-table-secondary font-mono break-all',
              quiet(row.original, state) && 'text-muted-foreground',
            )}
          >
            {body}
          </FadingText>
        );
      },
    }),
    ...(state === 'unresolved'
      ? []
      : [
          column.accessor('resolution', {
            id: 'resolution',
            header: 'Разбор',
            enableSorting: false,
            meta: { width: 'w-56', className: 'max-md:hidden' },
            // Кто разобрал и с каким комментарием; когда — в раскрытой строке и в подсказке
            // браузера: имя со временем в столбец не помещается.
            cell: ({ row }) => {
              const { resolution } = row.original;
              if (resolution === null) return <Badge variant="outline">Не разобрано</Badge>;
              return (
                <span className="flex flex-col gap-0.5 whitespace-normal text-muted-foreground">
                  <span
                    className="flex min-w-0 items-center gap-1"
                    title={`${resolution.by.name}, ${formatPreciseDateTime(resolution.at)}`}
                  >
                    <CheckIcon className="size-3.5 shrink-0" aria-hidden />
                    <span className="sr-only">Разобрал </span>
                    <span className={cn(!quiet(row.original, state) && 'text-foreground')}>
                      {resolution.by.name}
                    </span>
                  </span>
                  {/* Комментарий — до 1000 знаков: в строке начало, целиком — в раскрытой строке. */}
                  <FadingText className="type-table-secondary" title={resolution.comment}>
                    {resolution.comment}
                  </FadingText>
                </span>
              );
            },
          }),
        ]),
  ]);
}
