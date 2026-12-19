import type { InitiatorTaskCard, TextPart } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { TriangleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { initiatorTaskPath, routes } from '@/shared/config/routes';
import { formatAmount, formatDateTime, formatMoment, formatTaskNumber } from '@/shared/lib/format';
import { cn } from '@/shared/lib/utils';
import { Alert, AlertTitle } from '@/shared/ui/alert';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button, buttonVariants } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import { Skeleton } from '@/shared/ui/skeleton';
import { ApiError } from '@/shared/api';
import { TaskStatusBadge, taskCardQuery } from '@/entities/task';

/** Карточка задания инициатора: статус, «Ваше действие», пояснение, содержание и хронология. */
export function InitiatorTaskPage() {
  const number = Number(useParams().number);
  const valid = Number.isSafeInteger(number) && number > 0;
  const task = useQuery({ ...taskCardQuery(number), enabled: valid });

  if (!valid || (task.error instanceof ApiError && task.error.code === 'not_found')) {
    return <TaskNotFound />;
  }
  if (task.isError) {
    return (
      <ApiErrorAlert
        error={task.error}
        action={
          <Button size="sm" variant="outline" onClick={() => void task.refetch()}>
            Повторить
          </Button>
        }
      />
    );
  }
  if (task.data === undefined) return <TaskSkeleton />;
  return <TaskCard task={task.data} />;
}

function TaskCard({ task }: { task: InitiatorTaskCard }) {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Задание {formatTaskNumber(task.number)}</h1>
        {/* Статус меняется при опросе: экранный диктор объявит новый. */}
        <span role="status" aria-label="Статус задания" className="flex">
          <TaskStatusBadge status={task.status} label={task.statusLabel} />
        </span>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className={cn(!task.actionRequired && 'font-normal')}>
            {task.actionLine}
          </CardTitle>
          <CardDescription>{renderText(task.text)}</CardDescription>
        </CardHeader>
        {task.warning !== null && (
          <CardContent>
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>{task.warning}</AlertTitle>
            </Alert>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Содержание</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[max-content_1fr]">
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
          </dl>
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
                <span>{renderText(entry.text)}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}

/** Пояснение ядра: моменты времени показываются в поясе браузера. */
function renderText(parts: TextPart[]): string {
  return parts.map((part) => (typeof part === 'string' ? part : formatMoment(part.at))).join('');
}

function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{term}</dt>
      <dd>{children}</dd>
    </>
  );
}

function TaskLink({ number }: { number: number }) {
  return (
    <Link to={initiatorTaskPath(number)} className="underline underline-offset-4">
      {formatTaskNumber(number)}
    </Link>
  );
}

function TaskNotFound() {
  return (
    <div className="flex max-w-3xl flex-col items-start gap-3">
      <h1 className="text-xl font-semibold">Задание не найдено</h1>
      <Link to={routes.initiator.tasks} className={buttonVariants({ variant: 'outline' })}>
        К моим заданиям
      </Link>
    </div>
  );
}

function TaskSkeleton() {
  return (
    <div className="flex max-w-3xl flex-col gap-4" aria-busy="true">
      <Skeleton className="h-7 w-64" />
      <Skeleton className="h-24 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
