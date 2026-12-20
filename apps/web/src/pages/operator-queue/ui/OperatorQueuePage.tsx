import type { OperatorQueue } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { InboxIcon, SearchXIcon } from 'lucide-react';
import { useLayoutEffect, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router';
import {
  type QueueRow,
  type QueueVisit,
  queueRows,
  readQueueReturn,
} from '@/entities/queue-reason';
import { operatorCountersQuery, operatorQueueQuery } from '@/shared/api';
import { operatorTaskPath } from '@/shared/config/routes';
import { useSearchState } from '@/shared/lib/use-search-state';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button } from '@/shared/ui/button';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@/shared/ui/empty';
import { Freshness } from '@/shared/ui/freshness';
import { SearchInput } from '@/shared/ui/search-input';
import { Skeleton } from '@/shared/ui/skeleton';
import { matchesQuery, queueSearchCodec, queueSearchString } from '../model/queue-search';
import { rememberQueueScroll, takeQueueScroll } from '../model/queue-scroll';
import { useQuickActions } from '../model/quick-actions';
import { useHeldRows } from '../model/use-held-rows';
import { QueueTable } from './QueueTable';
import { ReasonRail } from './ReasonRail';

const NO_ROWS: QueueRow[] = [];

/**
 * «Очередь оператора» по варианту C этапа 6 «Разбор на месте»: причины колонкой слева, очередь —
 * одной таблицей. В «Все» сначала то, что снимает оператор, затем то, что уходит само (F1);
 * внутри причины старые первыми. Причина, поиск и сортировка — в адресе: «назад» из карточки
 * возвращает тот же вид и прокрутку (F14).
 */
export function OperatorQueuePage() {
  const queue = useQuery(operatorQueueQuery);
  const counters = useQuery(operatorCountersQuery);
  const [search, update] = useSearchState(queueSearchCodec);
  const quickActions = useQuickActions();
  const navigate = useNavigate();
  const location = useLocation();
  const returned = readQueueReturn(location.state);
  const returning = returned !== null;

  const allRows = useMemo(() => (queue.data ? queueRows(queue.data) : NO_ROWS), [queue.data]);
  const held = useHeldRows(allRows);
  const rows = useMemo(
    () =>
      held.rows.filter(
        (row) =>
          (search.reason === null || row.reason === search.reason) &&
          matchesQuery(row, search.query),
      ),
    [held.rows, search.reason, search.query],
  );

  const searchString = queueSearchString(search);
  const hasData = queue.data !== undefined;

  // «Назад» из карточки: прокрутка, где она была, как только очередь на экране.
  useLayoutEffect(() => {
    if (!returning || !hasData) return;
    const y = takeQueueScroll(location.search);
    if (y !== null) window.scrollTo(0, y);
  }, [returning, hasData, location.search]);

  const visitOf = (row: QueueRow): QueueVisit => ({ search: searchString, reason: row.reason });
  const leave = () => rememberQueueScroll(searchString);
  const open = (row: QueueRow) => {
    if (row.item.task === null) return;
    leave();
    void navigate(operatorTaskPath(row.item.task.number), { state: visitOf(row) });
  };

  const reasonLabel =
    search.reason === null
      ? 'Все'
      : (queue.data?.groups.find((group) => group.reason === search.reason)?.label ?? '');

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-xl font-semibold">Очередь оператора</h1>
        {/* Итог быстрого действия для диктора: строка с итогом может уже уйти из очереди. */}
        <p role="status" className="sr-only">
          {quickActions.announcement}
        </p>
        <Freshness
          updatedAt={queue.dataUpdatedAt}
          failed={queue.isRefetchError}
          error={queue.error}
        />
        <SearchInput
          value={search.query}
          onValueChange={(query) => update({ query }, { replace: true })}
          placeholder="Номер или получатель"
          className="w-full sm:ml-auto sm:w-72"
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[15rem_minmax(0,1fr)] xl:items-start xl:gap-6">
        <ReasonRail
          queue={queue.data}
          total={counters.data?.queue}
          unparsedMessages={counters.data?.unparsedMessages}
          search={search}
        />

        <div className="flex min-w-0 flex-col gap-3">
          {queue.isLoadingError && (
            <ApiErrorAlert error={queue.error} onRetry={() => void queue.refetch()} />
          )}
          {queue.isPending && <Skeleton className="h-96 w-full" />}
          {queue.data !== undefined && rows.length === 0 && (
            <QueueEmpty
              searching={search.query !== ''}
              allReasons={search.reason === null}
              onClearSearch={() => update({ query: '' }, { replace: true })}
            />
          )}
          {queue.data !== undefined && rows.length > 0 && (
            <QueueTable
              rows={rows}
              label={`Очередь: ${reasonLabel}`}
              showReason={search.reason === null}
              sort={search.sort}
              onSortChange={(sort) => update({ sort }, { replace: true })}
              now={queue.dataUpdatedAt}
              initialActiveKey={returned?.rowKey ?? null}
              onOpen={open}
              onLeave={leave}
              linkState={visitOf}
              onHold={held.hold}
              onRelease={held.release}
              quickActions={quickActions}
            />
          )}
          {queue.data !== undefined && (
            <TruncatedGroups queue={queue.data} reason={search.reason} />
          )}
        </div>
      </div>
    </div>
  );
}

function QueueEmpty({
  searching,
  allReasons,
  onClearSearch,
}: {
  searching: boolean;
  allReasons: boolean;
  onClearSearch: () => void;
}) {
  if (searching) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <SearchXIcon />
          </EmptyMedia>
          <EmptyTitle>Ничего не найдено</EmptyTitle>
          <EmptyDescription>Поиск идёт по номеру задания и получателю.</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button variant="outline" onClick={onClearSearch}>
            Сбросить поиск
          </Button>
        </EmptyContent>
      </Empty>
    );
  }
  return (
    <Empty className="border">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <InboxIcon />
        </EmptyMedia>
        <EmptyTitle>{allReasons ? 'Очередь пуста' : 'В этой причине заданий нет'}</EmptyTitle>
        {allReasons && (
          <EmptyDescription>
            Здесь появятся задания, которые требуют внимания оператора.
          </EmptyDescription>
        )}
      </EmptyHeader>
    </Empty>
  );
}

/** Группы, от которых пришли не все элементы: API отдаёт до 100 самых старых. */
function TruncatedGroups({
  queue,
  reason,
}: {
  queue: OperatorQueue;
  reason: OperatorQueue['groups'][number]['reason'] | null;
}) {
  const truncated = queue.groups.filter(
    (group) => (reason === null || group.reason === reason) && group.total > group.items.length,
  );
  if (truncated.length === 0) return null;
  return (
    <ul className="text-sm text-muted-foreground">
      {truncated.map((group) => (
        <li key={group.reason}>
          {group.label}: показаны {group.items.length} самых старых из {group.total}
        </li>
      ))}
    </ul>
  );
}
