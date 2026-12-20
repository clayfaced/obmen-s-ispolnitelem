import type { OperatorTaskCard } from '@obmen/contracts';
import { ArrowLeftIcon, ArrowRightIcon } from 'lucide-react';
import type { ReactNode, Ref } from 'react';
import { Link } from 'react-router';
import { operatorTaskStations, TaskPath, TaskStatusBadge } from '@/entities/task';
import {
  LEAVING_LABELS,
  QUEUE_REASON_META,
  type QueueReturn,
  queueReturnPath,
  queueRowKey,
  type QueueVisit,
} from '@/entities/queue-reason';
import { operatorTaskPath } from '@/shared/config/routes';
import { formatAmount, formatDuration, formatTaskNumber } from '@/shared/lib/format';
import { cn } from 'cn';
import { buttonVariants } from '@/shared/ui/button';
import { Hint } from '@/shared/ui/hint';
import { Moment } from '@/shared/ui/moment';
import type { QueuePlace } from '../model/queue-place';

/**
 * Шапка карточки тремя строками: «назад» в очередь с тем же видом и прокруткой (F14), номер,
 * статус и техническое состояние; путь задания одной линией (DESIGN.md, компактный — без времени);
 * сумма и получатель, у причин, которые уходят сами, — строка причины (F19), «Следующее: № …»
 * той же причины (F15).
 */
export function TaskHeader({
  task,
  visit,
  place,
  nextLinkRef,
  queueUpdatedAt,
  freshness,
}: {
  task: OperatorTaskCard;
  visit: QueueVisit | null;
  place: QueuePlace;
  /** «Следующее: № …»: на него уходит фокус после разбора записи. */
  nextLinkRef?: Ref<HTMLAnchorElement>;
  /** «Сейчас» для «сколько в очереди»: момент получения очереди. */
  queueUpdatedAt: number;
  freshness: ReactNode;
}) {
  const backState: QueueReturn | undefined =
    visit === null
      ? undefined
      : {
          restoreScroll: true,
          rowKey: queueRowKey(visit.reason, {
            operationKey: task.operationKey,
            task: { number: task.number },
          }),
        };

  return (
    <header className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Hint hint="В очередь">
          <Link
            to={queueReturnPath(visit)}
            state={backState}
            aria-label="В очередь"
            className={cn(buttonVariants({ variant: 'ghost', size: 'icon' }), '-ml-2')}
          >
            <ArrowLeftIcon />
          </Link>
        </Hint>
        <h1 className="type-page-title font-semibold tabular-nums">
          Задание {formatTaskNumber(task.number)}
        </h1>
        <TaskStatusBadge status={task.status} />
        <span className="text-sm text-muted-foreground">
          {task.techStateLabel} <Moment since={task.techStateSince} />
        </span>
        <span className="ml-auto">{freshness}</span>
      </div>
      {/* Путь — своей строкой: подписи станций в одну линию и на 1280 px. */}
      <TaskPath stations={operatorTaskStations(task)} compact className="max-w-[30rem]" />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
        <span>
          <span className="font-medium tabular-nums">{formatAmount(task.amountKopecks)}</span>
          <span className="text-muted-foreground"> · </span>
          {task.recipient.name}
        </span>
        {place.stateReasons.map((reason) => {
          const meta = QUEUE_REASON_META[reason.reason];
          const Icon = meta.icon;
          return (
            <Hint key={reason.reason} hint={meta.hint}>
              <span
                tabIndex={0}
                className="inline-flex items-center gap-1.5 rounded-md border bg-card px-2 py-0.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                <span className="font-medium">{reason.label}</span>
                <span className="text-muted-foreground">
                  · {formatDuration(reason.since, queueUpdatedAt)} в очереди ·{' '}
                  {LEAVING_LABELS[meta.leaving]}
                </span>
              </span>
            </Hint>
          );
        })}
        {place.next !== null && (
          <Link
            ref={nextLinkRef}
            to={operatorTaskPath(place.next.number)}
            state={{ search: visit?.search ?? '', reason: place.next.reason } satisfies QueueVisit}
            className={cn(buttonVariants({ variant: 'secondary', size: 'sm' }), 'sm:ml-auto')}
          >
            Следующее: {formatTaskNumber(place.next.number)}
            <ArrowRightIcon data-icon="inline-end" aria-hidden />
          </Link>
        )}
      </div>
    </header>
  );
}
