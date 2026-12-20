import type { InitiatorTaskCard } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftIcon } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  initiatorTaskCardQuery,
  parseTaskNumber,
  TaskCardSkeleton,
  TaskNotFound,
} from '@/entities/task';
import { ApiError } from '@/shared/api';
import { initiatorTaskPath, routes } from '@/shared/config/routes';
import { formatAmount, formatDateTime, formatTaskNumber } from '@/shared/lib/format';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Detail, DetailList } from '@/shared/ui/details';
import { StaleDataNotice } from '@/shared/ui/stale-data-notice';
import { StatusBlock } from './StatusBlock';
import { TaskTimeline } from './TaskTimeline';

/**
 * Карточка задания инициатора (вариант A этапа 6): сверху блок статуса, ниже в две колонки —
 * содержание и хронология. Карточка опрашивается раз в 5 с.
 */
export function InitiatorTaskPage() {
  const number = parseTaskNumber(useParams().number);
  const task = useQuery({ ...initiatorTaskCardQuery(number ?? 0), enabled: number !== null });

  if (number === null || (task.error instanceof ApiError && task.error.code === 'not_found')) {
    return <TaskNotFound backTo={routes.initiator.tasks} backLabel="К моим заданиям" />;
  }
  if (task.isLoadingError) {
    return <ApiErrorAlert error={task.error} onRetry={() => void task.refetch()} />;
  }
  if (task.data === undefined) return <TaskCardSkeleton className="max-w-4xl" />;
  return (
    // Своё состояние у карточки каждого задания: смена статуса не объявляется при переходе
    // по ссылке «Заменяет / Заменено».
    <TaskCard
      key={task.data.number}
      task={task.data}
      notice={
        task.isRefetchError && <StaleDataNotice error={task.error} updatedAt={task.dataUpdatedAt} />
      }
    />
  );
}

/** `notice` — строка вверху, если карточку не удалось обновить. */
function TaskCard({ task, notice }: { task: InitiatorTaskCard; notice: ReactNode }) {
  const headingId = useId();
  const contentId = useId();
  const timelineId = useId();
  const announcement = useStatusAnnouncement(task);

  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <Link
          to={routes.initiator.tasks}
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeftIcon className="size-4" aria-hidden />
          Мои задания
        </Link>
        {notice}
      </div>

      <StatusBlock task={task} headingId={headingId} />
      {/* Заголовок не объявляется сам: смену статуса при опросе объявляет живая область. */}
      <div role="status" aria-label="Смена статуса" className="sr-only">
        {announcement}
      </div>

      <div className="grid gap-8 md:grid-cols-2">
        <section aria-labelledby={contentId} className="flex flex-col gap-3">
          <h2 id={contentId} className="font-semibold">
            Содержание
          </h2>
          <DetailList>
            <Detail term="Получатель">{task.recipient.name}</Detail>
            <Detail term="Сумма">
              <span className="tabular-nums">{formatAmount(task.amountKopecks)}</span>
            </Detail>
            <Detail term="Назначение">
              <span className="break-words whitespace-pre-wrap">{task.purpose}</span>
            </Detail>
            <Detail term="Создано">{formatDateTime(task.createdAt)}</Detail>
            {task.replacesNumber !== null && (
              <Detail term="Заменяет">
                <TaskLink number={task.replacesNumber} />
              </Detail>
            )}
            {task.replacedByNumber !== null && (
              <Detail term="Заменено">
                <TaskLink number={task.replacedByNumber} />
              </Detail>
            )}
          </DetailList>
        </section>
        <section aria-labelledby={timelineId} className="flex flex-col gap-3">
          <h2 id={timelineId} className="font-semibold">
            Хронология
          </h2>
          <TaskTimeline entries={task.timeline} labelId={timelineId} />
        </section>
      </div>
    </div>
  );
}

/**
 * Текст для живой области: пусто, пока статус тот же, что при открытии карточки; после смены
 * при опросе — «Статус изменился: Выполнено»; если нужно действие инициатора — и оно.
 */
function useStatusAnnouncement(task: InitiatorTaskCard): string {
  const [seen, setSeen] = useState({ status: task.status, announcement: '' });
  if (seen.status !== task.status) {
    const action = task.actionRequired ? `. ${task.actionLine}` : '';
    const next = {
      status: task.status,
      announcement: `Статус изменился: ${task.statusLabel}${action}`,
    };
    setSeen(next);
    return next.announcement;
  }
  return seen.announcement;
}

function TaskLink({ number }: { number: number }) {
  return (
    <Link to={initiatorTaskPath(number)} className="underline underline-offset-4">
      {formatTaskNumber(number)}
    </Link>
  );
}
