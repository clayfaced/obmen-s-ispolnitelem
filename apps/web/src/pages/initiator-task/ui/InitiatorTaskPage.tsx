import type { InitiatorTaskCard } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeftIcon } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { Link, useParams } from 'react-router';
import { initiatorTaskCardQuery, parseTaskNumber, TaskNotFound } from '@/entities/task';
import { ApiError } from '@/shared/api';
import { initiatorTaskPath, routes } from '@/shared/config/routes';
import { formatAmount, formatDateTime, formatTaskNumber } from '@/shared/lib/format';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Detail, DetailList } from '@/shared/ui/details';
import { Freshness } from '@/shared/ui/freshness';
import { Skeleton } from '@/shared/ui/skeleton';
import { StatusBlock } from './StatusBlock';
import { TaskTimeline } from './TaskTimeline';

/** Лист раздела под блоком статуса: белый, с волосяной обводкой, без тени (DESIGN.md). */
const SHEET = 'flex flex-col gap-3 rounded-lg border bg-card p-4 sm:p-6';

/**
 * Карточка задания инициатора (вариант A этапа 6, DESIGN.md «Карточки»): до 56rem шириной,
 * сверху блок статуса, ниже в две колонки — листы «Содержание» и «Хронология». Ссылка назад
 * к «Моим заданиям» есть и пока карточка грузится, и при ошибке. Карточка опрашивается раз в 5 с.
 */
export function InitiatorTaskPage() {
  const number = parseTaskNumber(useParams().number);
  const task = useQuery({ ...initiatorTaskCardQuery(number ?? 0), enabled: number !== null });

  if (number === null || (task.error instanceof ApiError && task.error.code === 'not_found')) {
    return <TaskNotFound backTo={routes.initiator.tasks} backLabel="К моим заданиям" />;
  }
  if (task.isLoadingError) {
    return (
      <CardFrame top={<BackLink />}>
        <ApiErrorAlert error={task.error} onRetry={() => void task.refetch()} />
      </CardFrame>
    );
  }
  if (task.data === undefined) {
    return (
      <CardFrame top={<BackLink />}>
        <CardSkeleton />
      </CardFrame>
    );
  }
  return (
    // Своё состояние у карточки каждого задания: смена статуса не объявляется при переходе
    // по ссылке «Заменяет / Заменено».
    <TaskCard
      key={task.data.number}
      task={task.data}
      freshness={
        <Freshness updatedAt={task.dataUpdatedAt} failed={task.isRefetchError} error={task.error} />
      }
    />
  );
}

/** Рамка карточки: наибольшая ширина и шаг 24 px между крупными блоками; `top` — строка вверху. */
function CardFrame({ top, children }: { top: ReactNode; children: ReactNode }) {
  return (
    <div className="flex max-w-4xl flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">{top}</div>
      {children}
    </div>
  );
}

/**
 * Заготовка карточки на первую загрузку — в той же раскладке: лист блока статуса и под ним
 * два листа. Заготовки — на белом, на поле их не видно.
 */
function CardSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <div className={SHEET}>
        <Skeleton className="h-8 w-72 max-w-full" />
        <Skeleton className="h-4 w-56 max-w-full" />
        <Skeleton className="mt-3 h-12 w-full max-w-2xl" />
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        {['content', 'timeline'].map((key) => (
          <div key={key} className={SHEET}>
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-28 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Назад к списку — ссылка, поэтому синяя (The Action-Only Blue Rule). */
function BackLink() {
  return (
    <Link
      to={routes.initiator.tasks}
      className="inline-flex items-center gap-1 rounded-sm text-sm font-medium text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <ArrowLeftIcon className="size-4" aria-hidden />
      Мои задания
    </Link>
  );
}

/** `freshness` — когда карточка обновлялась; если не удалось — почему. */
function TaskCard({ task, freshness }: { task: InitiatorTaskCard; freshness: ReactNode }) {
  const headingId = useId();
  const contentId = useId();
  const timelineId = useId();
  const announcement = useStatusAnnouncement(task);

  return (
    <CardFrame
      top={
        <>
          <BackLink />
          {freshness}
        </>
      }
    >
      <StatusBlock task={task} headingId={headingId} />
      {/* Заголовок не объявляется сам: смену статуса при опросе объявляет живая область. */}
      <div role="status" aria-label="Смена статуса" className="sr-only">
        {announcement}
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <section aria-labelledby={contentId} className={SHEET}>
          <h2 id={contentId} className="type-section-title font-semibold">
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
        <section aria-labelledby={timelineId} className={SHEET}>
          <h2 id={timelineId} className="type-section-title font-semibold">
            Хронология
          </h2>
          <TaskTimeline entries={task.timeline} labelId={timelineId} />
        </section>
      </div>
    </CardFrame>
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
    <Link
      to={initiatorTaskPath(number)}
      className="font-medium text-primary tabular-nums underline-offset-4 hover:underline"
    >
      {formatTaskNumber(number)}
    </Link>
  );
}
