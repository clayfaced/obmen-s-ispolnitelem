import type { QueueGroup, QueueItem } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { InboxIcon, MailWarningIcon } from 'lucide-react';
import { Link } from 'react-router';
import { TaskStatusBadge } from '@/entities/task';
import { operatorCountersQuery } from '@/shared/api';
import { operatorTaskPath } from '@/shared/config/routes';
import { formatAmount, formatDateTime, formatMoment, formatTaskNumber } from '@/shared/lib/format';
import { cn } from '@/shared/lib/utils';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/shared/ui/empty';
import { Skeleton } from '@/shared/ui/skeleton';
import { operatorQueueQuery } from '../api/operator-queue';

/**
 * «Очередь оператора» — стартовая страница оператора: задания по причинам, внутри группы
 * самые старые сверху (ADR-0016). Показаны только непустые группы. Опрос раз в 5 с.
 */
export function OperatorQueuePage() {
  const queue = useQuery(operatorQueueQuery);
  const counters = useQuery(operatorCountersQuery);
  const unparsed = counters.data?.unparsedMessages ?? 0;
  const groups = queue.data?.groups.filter((group) => group.total > 0);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Очередь оператора</h1>
        {unparsed > 0 && (
          <Badge variant="outline" className="tabular-nums">
            <MailWarningIcon data-icon="inline-start" aria-hidden />
            Неразобранные сообщения: {unparsed}
          </Badge>
        )}
      </div>

      {queue.isError && (
        <ApiErrorAlert
          error={queue.error}
          action={
            <Button size="sm" variant="outline" onClick={() => void queue.refetch()}>
              Повторить
            </Button>
          }
        />
      )}

      {queue.isPending && <QueueSkeleton />}

      {groups?.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <InboxIcon />
            </EmptyMedia>
            <EmptyTitle>Очередь пуста</EmptyTitle>
            <EmptyDescription>
              Здесь появятся задания, которые требуют внимания оператора.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}

      {groups?.map((group) => (
        <QueueGroupSection key={group.reason} group={group} now={queue.dataUpdatedAt} />
      ))}
    </div>
  );
}

/** Группа причины: название с числом и элементы, старые сверху. */
function QueueGroupSection({ group, now }: { group: QueueGroup; now: number }) {
  const headingId = `queue-${group.reason}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="flex items-center gap-2 font-medium">
        {group.label}
        <Badge variant="secondary" className="tabular-nums">
          {group.total}
        </Badge>
      </h2>
      <ul className="divide-y rounded-lg border">
        {group.items.map((item) => (
          <li key={item.task?.number ?? item.operationKey}>
            <QueueItemRow item={item} now={now} />
          </li>
        ))}
      </ul>
      {group.total > group.items.length && (
        <p className="text-sm text-muted-foreground">
          Показаны {group.items.length} самых старых из {group.total}
        </p>
      )}
    </section>
  );
}

/** Строка элемента: номер, получатель и записи, статус, сумма, с какого момента в причине. */
const ROW =
  'grid grid-cols-[5rem_1fr_auto] items-center gap-x-4 px-4 py-3 text-sm sm:grid-cols-[5rem_1fr_13rem_8rem_7rem]';

/**
 * Элемент группы ведёт в карточку задания. Расхождение по операции, которой у нас нет,
 * карточки не имеет: вместо номера — ключ операции.
 */
function QueueItemRow({ item, now }: { item: QueueItem; now: number }) {
  const { task } = item;
  const details = (
    <span className="flex min-w-0 flex-col gap-1">
      {task !== null ? (
        <span className="truncate" title={task.recipient.name}>
          {task.recipient.name}
        </span>
      ) : (
        <span className="font-mono text-xs break-all" title="Ключ операции">
          {item.operationKey}
        </span>
      )}
      {item.records.map((record) => (
        <span key={record.id} className="flex items-center gap-2 text-muted-foreground">
          {record.critical && <Badge variant="destructive">Критично</Badge>}
          <span className="min-w-0 break-words">{record.description}</span>
        </span>
      ))}
    </span>
  );
  const since = (
    <span className="text-right whitespace-nowrap text-muted-foreground">
      с{' '}
      <time dateTime={item.since} title={formatDateTime(item.since)}>
        {formatMoment(item.since, new Date(now))}
      </time>
    </span>
  );

  if (task === null) {
    return (
      <div className={ROW}>
        <span className="text-xs whitespace-nowrap text-muted-foreground">нет задания</span>
        {details}
        <span className="hidden sm:block" />
        <span className="hidden sm:block" />
        {since}
      </div>
    );
  }

  return (
    <Link
      to={operatorTaskPath(task.number)}
      className={cn(
        ROW,
        'transition-colors outline-none hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50',
      )}
    >
      <span className="font-medium">{formatTaskNumber(task.number)}</span>
      {details}
      <span className="hidden sm:block">
        <TaskStatusBadge status={task.status} label={task.statusLabel} />
      </span>
      <span className="hidden text-right tabular-nums sm:block">
        {formatAmount(task.amountKopecks)}
      </span>
      {since}
    </Link>
  );
}

function QueueSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-hidden>
      <Skeleton className="h-6 w-48" />
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-14 w-full" />
    </div>
  );
}
