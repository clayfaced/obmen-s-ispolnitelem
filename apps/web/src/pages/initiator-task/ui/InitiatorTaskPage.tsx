import type { InitiatorTaskCard } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { TriangleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { initiatorTaskPath, routes } from '@/shared/config/routes';
import {
  formatAmount,
  formatDateTime,
  formatTaskNumber,
  formatTextParts,
} from '@/shared/lib/format';
import { cn } from 'cn';
import { Alert, AlertTitle } from '@/shared/ui/alert';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import { Detail, DetailList } from '@/shared/ui/details';
import { StaleDataNotice } from '@/shared/ui/stale-data-notice';
import { ApiError } from '@/shared/api';
import {
  initiatorTaskCardQuery,
  parseTaskNumber,
  TaskCardSkeleton,
  TaskNotFound,
  TaskStatusBadge,
} from '@/entities/task';

/** Карточка задания инициатора: статус, «Ваше действие», пояснение, содержание и хронология. */
export function InitiatorTaskPage() {
  const number = parseTaskNumber(useParams().number);
  const task = useQuery({ ...initiatorTaskCardQuery(number ?? 0), enabled: number !== null });

  if (number === null || (task.error instanceof ApiError && task.error.code === 'not_found')) {
    return <TaskNotFound backTo={routes.initiator.tasks} backLabel="К моим заданиям" />;
  }
  if (task.isLoadingError) {
    return <ApiErrorAlert error={task.error} onRetry={() => void task.refetch()} />;
  }
  if (task.data === undefined) return <TaskCardSkeleton className="max-w-3xl" />;
  return (
    <TaskCard
      task={task.data}
      notice={
        task.isRefetchError && <StaleDataNotice error={task.error} updatedAt={task.dataUpdatedAt} />
      }
    />
  );
}

/** `notice` — строка у заголовка, если карточку не удалось обновить. */
function TaskCard({ task, notice }: { task: InitiatorTaskCard; notice: ReactNode }) {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Задание {formatTaskNumber(task.number)}</h1>
        {/* Статус меняется при опросе: экранный диктор объявит новый. */}
        <span role="status" aria-label="Статус задания" className="flex">
          <TaskStatusBadge status={task.status} />
        </span>
        {notice}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className={cn(!task.actionRequired && 'font-normal')}>
            {task.actionLine}
          </CardTitle>
          <CardDescription>{formatTextParts(task.text)}</CardDescription>
        </CardHeader>
        {task.warning !== null && (
          <CardContent>
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>{task.warning.text}</AlertTitle>
            </Alert>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Содержание</CardTitle>
        </CardHeader>
        <CardContent>
          <DetailList>
            <Detail term="Получатель">{task.recipient.name}</Detail>
            <Detail term="Сумма">{formatAmount(task.amountKopecks)}</Detail>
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
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Хронология</CardTitle>
        </CardHeader>
        <CardContent>
          <ol aria-label="Хронология" className="flex flex-col gap-3 text-sm">
            {task.timeline.map((entry) => (
              <li key={`${entry.at}-${entry.kind}`} className="flex flex-col sm:flex-row sm:gap-4">
                <time dateTime={entry.at} className="shrink-0 text-muted-foreground sm:w-44">
                  {formatDateTime(entry.at)}
                </time>
                <span>{formatTextParts(entry.text)}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}

function TaskLink({ number }: { number: number }) {
  return (
    <Link to={initiatorTaskPath(number)} className="underline underline-offset-4">
      {formatTaskNumber(number)}
    </Link>
  );
}
