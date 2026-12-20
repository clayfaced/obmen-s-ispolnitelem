import type { AuditActor, AuditEntry } from '@obmen/contracts';
import { cn } from 'cn';
import { ChevronRightIcon } from 'lucide-react';
import { createContext, use } from 'react';
import { formatEventTime, formatPreciseDateTime, formatTextParts } from '@/shared/lib/format';
import { createServerColumnHelper } from '@/shared/ui/server-table';
import { AuditObjectRef } from './AuditObjectRef';

const column = createServerColumnHelper<AuditEntry>();

/** Кольцо фокуса кнопки раскрытия: строка таблицы рамку не рисует. */
const DISCLOSURE =
  'inline-flex items-center gap-1.5 rounded-sm text-left tabular-nums outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-foreground';

/** Автор записи; `null` — Система (ADR-0014). */
export function actorName(actor: AuditActor | null): string {
  return actor?.name ?? 'Система';
}

/** Какая запись раскрыта и как раскрыть другую: общее для кнопок раскрытия всех строк. */
interface Expansion {
  openId: string | null;
  toggle: (entry: AuditEntry) => void;
  /** Идентификатор блока подробностей строки — для `aria-controls`. */
  detailsIdOf: (entry: AuditEntry) => string;
}

/**
 * Раскрытие строк приходит в ячейки через контекст, а не в столбцы: столбцы не меняются,
 * поэтому кнопка раскрытия не пересоздаётся при щелчке и фокус остаётся на ней.
 */
export const ExpansionContext = createContext<Expansion>({
  openId: null,
  toggle: () => undefined,
  detailsIdOf: () => '',
});

function DisclosureButton({ entry }: { entry: AuditEntry }) {
  const { openId, toggle, detailsIdOf } = use(ExpansionContext);
  const open = entry.id === openId;
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-controls={open ? detailsIdOf(entry) : undefined}
      onClick={() => toggle(entry)}
      className={DISCLOSURE}
    >
      <ChevronRightIcon
        className={cn(
          'size-4 shrink-0 text-muted-foreground transition-transform duration-150',
          open && 'rotate-90',
        )}
        aria-hidden
      />
      <time
        dateTime={entry.at}
        title={formatPreciseDateTime(entry.at)}
        className="max-sm:whitespace-normal"
      >
        {formatEventTime(entry.at)}
      </time>
    </button>
  );
}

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
    cell: ({ row }) => <DisclosureButton entry={row.original} />,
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
