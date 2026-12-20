import type { OperatorTaskCard, QueueReason } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router';
import { readQueueVisit, type QueueVisit } from '@/entities/queue-reason';
import { parseTaskNumber, TaskCardSkeleton, TaskNotFound } from '@/entities/task';
import { ApiError, operatorQueueQuery, operatorTaskCardQuery, pollingUnless } from '@/shared/api';
import { routes } from '@/shared/config/routes';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Freshness } from '@/shared/ui/freshness';
import { Separator } from '@/shared/ui/separator';
import { useCardActionHandlers } from '../model/action-handlers';
import { queuePlace } from '../model/queue-place';
import { AttentionBlock, type ResolvingRecord } from './AttentionBlock';
import { ExchangeJournal, type JournalFocus } from './ExchangeJournal';
import { TaskActions } from './TaskActions';
import { TaskHeader } from './TaskHeader';
import { ContentDetails, StateDetails } from './TaskDetails';

/**
 * Карточка задания оператора по варианту C этапа 6 «Разбор на месте»: в центре журнал обмена,
 * справа колонка — что требует разбора, действия, что происходит и содержание. В разметке
 * колонка идёт раньше журнала: с клавиатуры действия ближе (F17); на узком экране она
 * под журналом.
 *
 * Пока пишется комментарий к разбору записи, карточка не опрашивается: запись не уйдёт
 * из-под рук. Что изменилось за это время, покажет «Задание изменилось» при отправке.
 */
export function OperatorTaskPage() {
  const number = parseTaskNumber(useParams().number);
  const [commenting, setCommenting] = useState<{ number: number; recordId: string } | null>(null);
  const resolvingId = commenting?.number === number ? commenting.recordId : null;
  const task = useQuery({
    ...operatorTaskCardQuery(number ?? 0),
    enabled: number !== null,
    // Форма есть, пока её запись в карточке: ушла запись — ушла и форма, опрос продолжается.
    ...pollingUnless<OperatorTaskCard>(
      (card) => card?.queueRecords.some((record) => record.id === resolvingId) === true,
    ),
  });
  const location = useLocation();

  // Карточка открывается сверху, в том числе по «Следующее: № …».
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, [number]);

  if (number === null || (task.error instanceof ApiError && task.error.code === 'not_found')) {
    return <TaskNotFound backTo={routes.operator.queue} backLabel="В очередь" />;
  }
  if (task.isLoadingError) {
    return <ApiErrorAlert error={task.error} onRetry={() => void task.refetch()} />;
  }
  if (task.data === undefined) return <TaskCardSkeleton />;
  return (
    <TaskCard
      key={number}
      task={task.data}
      fetchedAt={task.dataUpdatedAt}
      visit={readQueueVisit(location.state)}
      resolving={{
        id: resolvingId,
        change: (recordId) => setCommenting(recordId === null ? null : { number, recordId }),
      }}
      freshness={
        <Freshness updatedAt={task.dataUpdatedAt} failed={task.isRefetchError} error={task.error} />
      }
    />
  );
}

function TaskCard({
  task,
  fetchedAt,
  visit,
  resolving,
  freshness,
}: {
  task: OperatorTaskCard;
  fetchedAt: number;
  visit: QueueVisit | null;
  resolving: ResolvingRecord;
  freshness: React.ReactNode;
}) {
  const queue = useQuery(operatorQueueQuery);
  // Причина последней разобранной записи: «Следующее» — из неё, если карточка открыта не из очереди.
  const [resolvedReason, setResolvedReason] = useState<QueueReason | null>(null);
  // Запись ушла — разобрана или её разобрал другой оператор: форма исчезает вместе с ней. Когда
  // карточка из ответа уже на экране, фокус — на колонку разбора, если в ней остались записи,
  // иначе на «Следующее» (F15).
  const focusAfterResolve = useRef<number | null>(null);
  const nextLink = useRef<HTMLAnchorElement>(null);
  const aside = useRef<HTMLElement>(null);
  const handlers = useCardActionHandlers(task, {
    onResolveSettled: (record, card) => {
      if (card === null || card.queueRecords.some((open) => open.id === record.id)) return;
      setResolvedReason(record.kind);
      resolving.change(null);
      focusAfterResolve.current = card.version;
    },
  });
  const [journalFocus, setJournalFocus] = useState<JournalFocus | null>(null);
  const stateId = useId();
  const contentId = useId();
  const place = queuePlace(queue.data, task.number, visit?.reason ?? resolvedReason);

  useEffect(() => {
    if (focusAfterResolve.current === null || task.version < focusAfterResolve.current) return;
    focusAfterResolve.current = null;
    const next = task.queueRecords.length === 0 ? nextLink.current : null;
    (next ?? aside.current)?.focus();
  });

  return (
    <div className="flex flex-col gap-5">
      <TaskHeader
        task={task}
        visit={visit}
        place={place}
        nextLinkRef={nextLink}
        queueUpdatedAt={queue.dataUpdatedAt}
        freshness={freshness}
      />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <aside
          ref={aside}
          tabIndex={-1}
          aria-label="Разбор задания"
          className="flex flex-col gap-5 text-sm outline-none max-lg:order-last lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:-m-1 lg:max-h-[calc(100svh-2rem)] lg:overflow-y-auto lg:p-1"
        >
          {task.queueRecords.length > 0 && (
            <AttentionBlock
              task={task}
              resolve={handlers.resolve}
              resolving={resolving}
              onShowInJournal={(keys) =>
                setJournalFocus((current) => ({ keys, token: (current?.token ?? 0) + 1 }))
              }
            />
          )}
          <TaskActions task={task} handlers={handlers} />
          <section aria-labelledby={stateId} className="flex flex-col gap-2">
            <h2 id={stateId} className="type-section-title font-semibold">
              Что происходит
            </h2>
            <StateDetails task={task} fetchedAt={fetchedAt} />
          </section>
          <Separator />
          <section aria-labelledby={contentId} className="flex flex-col gap-2">
            <h2 id={contentId} className="type-section-title font-semibold">
              Содержание
            </h2>
            <ContentDetails task={task} />
          </section>
        </aside>
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <ExchangeJournal entries={task.journal} focus={journalFocus} />
        </div>
      </div>
    </div>
  );
}
