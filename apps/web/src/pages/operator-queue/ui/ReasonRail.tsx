import type { OperatorQueue, QueueReason } from '@obmen/contracts';
import { cn } from 'cn';
import { LayersIcon, type LucideIcon, MailWarningIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { QUEUE_REASON_GROUPS, QUEUE_REASON_META } from '@/entities/queue-reason';
import { routes } from '@/shared/config/routes';
import { Hint } from '@/shared/ui/hint';
import { Separator } from '@/shared/ui/separator';
import { type QueueSearch, queueSearchString } from '../model/queue-search';

interface ReasonRailProps {
  queue: OperatorQueue | undefined;
  /** Заданий в очереди, каждое один раз, даже если оно в нескольких причинах. */
  total: number | undefined;
  unparsedMessages: number | undefined;
  search: QueueSearch;
}

const ALL_HINT =
  'Сначала то, что снимает оператор, затем то, что уходит само; внутри причины старые первыми. Задание в нескольких причинах стоит в каждой.';

/**
 * Колонка причин слева: «Все», причины двумя группами — «Снимает оператор» и «Уходят сами» —
 * с числом, внизу — неразобранные сообщения. Причина — ссылка на ту же очередь с фильтром:
 * поиск и сортировка сохраняются. До 1100 px колонка сворачивается в строку над таблицей:
 * у причин остаются иконка и число, название — у выбранной и в подсказке.
 */
export function ReasonRail({ queue, total, unparsedMessages, search }: ReasonRailProps) {
  const countOf = (reason: QueueReason) =>
    queue?.groups.find((group) => group.reason === reason)?.total;
  const labelOf = (reason: QueueReason) =>
    queue?.groups.find((group) => group.reason === reason)?.label ?? '';

  return (
    <nav
      aria-label="Причины очереди"
      className="flex flex-wrap items-center gap-1 text-sm min-[1101px]:flex-col min-[1101px]:flex-nowrap min-[1101px]:items-stretch min-[1101px]:gap-4"
    >
      <RailLink
        icon={LayersIcon}
        label="Все"
        count={total}
        hint={ALL_HINT}
        to={routes.operator.queue + queueSearchString({ ...search, reason: null })}
        active={search.reason === null}
      />
      {QUEUE_REASON_GROUPS.map((group) => (
        <section
          key={group.leaving}
          aria-labelledby={`queue-rail-${group.leaving}`}
          className="flex flex-wrap items-center gap-1 max-[1100px]:border-l max-[1100px]:pl-1 min-[1101px]:flex-col min-[1101px]:items-stretch min-[1101px]:gap-0.5"
        >
          <h2
            id={`queue-rail-${group.leaving}`}
            className="px-2 pb-1 text-xs text-muted-foreground max-[1100px]:sr-only"
          >
            {group.label}
          </h2>
          {group.reasons.map((reason) => (
            <RailLink
              key={reason}
              icon={QUEUE_REASON_META[reason].icon}
              label={labelOf(reason)}
              count={countOf(reason)}
              hint={QUEUE_REASON_META[reason].hint}
              to={routes.operator.queue + queueSearchString({ ...search, reason })}
              active={search.reason === reason}
            />
          ))}
        </section>
      ))}
      <Separator className="max-[1100px]:hidden" />
      {/* Своей страницы у неразобранных сообщений пока нет: здесь только их число. */}
      <p className="flex items-center gap-2 px-2 py-1.5 text-muted-foreground max-[1100px]:border-l max-[1100px]:pl-3">
        <MailWarningIcon className="size-4 shrink-0" aria-hidden />
        <span className="max-[1100px]:sr-only">Неразобранные сообщения</span>
        <Count value={unparsedMessages} />
      </p>
    </nav>
  );
}

function RailLink({
  icon: Icon,
  label,
  count,
  hint,
  to,
  active,
}: {
  icon: LucideIcon;
  label: string;
  count: number | undefined;
  hint: ReactNode;
  to: string;
  active: boolean;
}) {
  const empty = count === 0 && !active;
  return (
    <Hint
      side="right"
      hint={
        <span>
          <span className="font-medium min-[1101px]:hidden">{label}. </span>
          {hint}
        </span>
      }
    >
      <Link
        to={to}
        aria-current={active ? 'true' : undefined}
        className={cn(
          'flex items-center gap-2 rounded-md px-2 py-1.5 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-foreground',
          active ? 'bg-muted font-medium' : 'hover:bg-muted/60',
          empty && 'text-muted-foreground',
        )}
      >
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className={cn('truncate', !active && 'max-[1100px]:sr-only')}>{label}</span>
        <Count value={count} />
      </Link>
    </Hint>
  );
}

function Count({ value }: { value: number | undefined }) {
  return <span className="ml-auto pl-1 tabular-nums">{value ?? ''}</span>;
}
