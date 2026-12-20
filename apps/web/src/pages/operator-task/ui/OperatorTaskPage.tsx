import type { OperatorTaskCard } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { TriangleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { TaskStatusBadge } from '@/entities/task';
import { ApiError } from '@/shared/api';
import { operatorTaskPath, routes } from '@/shared/config/routes';
import { formatAmount, formatDateTime, formatTaskNumber } from '@/shared/lib/format';
import { Alert, AlertDescription, AlertTitle } from '@/shared/ui/alert';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Badge } from '@/shared/ui/badge';
import { buttonVariants } from '@/shared/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/shared/ui/card';
import { Moment } from '@/shared/ui/moment';
import { Skeleton } from '@/shared/ui/skeleton';
import { StaleDataNotice } from '@/shared/ui/stale-data-notice';
import { operatorTaskCardQuery } from '../api/operator-task-card';
import { ExchangeJournal } from './ExchangeJournal';

/**
 * Карточка задания оператора: что с заданием и что система сделает сама, открытые записи
 * очереди, содержание только для чтения и журнал обмена. Кнопок действий пока нет; ответ API
 * уже несёт список действий с причинами недоступности (`actions`), кнопки рисуются по нему.
 */
export function OperatorTaskPage() {
  const number = Number(useParams().number);
  const valid = Number.isSafeInteger(number) && number > 0;
  const task = useQuery({ ...operatorTaskCardQuery(number), enabled: valid });

  if (!valid || (task.error instanceof ApiError && task.error.code === 'not_found')) {
    return <TaskNotFound />;
  }
  if (task.isLoadingError) {
    return <ApiErrorAlert error={task.error} onRetry={() => void task.refetch()} />;
  }
  if (task.data === undefined) return <TaskSkeleton />;
  return (
    <TaskCard
      task={task.data}
      fetchedAt={task.dataUpdatedAt}
      notice={
        task.isRefetchError && <StaleDataNotice error={task.error} updatedAt={task.dataUpdatedAt} />
      }
    />
  );
}

/**
 * `fetchedAt` — когда получены данные: от него «попытка сейчас» и «попытка в 12:05».
 * `notice` — строка у заголовка, если карточку не удалось обновить.
 */
function TaskCard({
  task,
  fetchedAt,
  notice,
}: {
  task: OperatorTaskCard;
  fetchedAt: number;
  notice: ReactNode;
}) {
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Задание {formatTaskNumber(task.number)}</h1>
        <TaskStatusBadge status={task.status} label={task.statusLabel} />
        {notice}
      </div>

      {task.queueRecords.map((record) => (
        <Alert key={record.id} variant={record.critical ? 'destructive' : 'default'}>
          <TriangleAlertIcon />
          <AlertTitle>
            {record.kindLabel}
            {record.critical && ' — критично'}
          </AlertTitle>
          <AlertDescription>
            <p>{record.description}</p>
            <p>
              <time dateTime={record.createdAt}>{formatDateTime(record.createdAt)}</time>
            </p>
          </AlertDescription>
        </Alert>
      ))}

      <Card>
        <CardHeader>
          <CardTitle>{task.techStateLabel}</CardTitle>
          <CardDescription>
            <Moment since={task.techStateSince} />
          </CardDescription>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[max-content_1fr]">
            <Detail term="Дальше">
              <NextAction task={task} fetchedAt={fetchedAt} />
            </Detail>
            {task.failingSince !== null && (
              <Detail term="Исполнитель недоступен">
                <Moment since={task.failingSince} />
              </Detail>
            )}
            {task.notFoundFinalAt !== null && (
              <Detail term="Ответ исполнителя">
                окончательно «такой операции нет» <Moment at={task.notFoundFinalAt} />
              </Detail>
            )}
            {task.receiptAt !== null && (
              <Detail term="Квитанция">
                получена <Moment at={task.receiptAt} />
              </Detail>
            )}
            {task.result !== null && (
              <>
                <Detail term="Результат">платёжный документ {task.result.paymentDocument}</Detail>
                <Detail term="Время исполнения">
                  <time dateTime={task.result.executedAt}>
                    {formatDateTime(task.result.executedAt)}
                  </time>
                </Detail>
              </>
            )}
            {task.rejection !== null && (
              <Detail term="Отказ">
                {task.rejection.text} ({task.rejection.code})
              </Detail>
            )}
            {task.infoSourceLabel !== null && (
              <Detail term="Сведения">{task.infoSourceLabel}</Detail>
            )}
            {task.closure !== null && (
              <Detail term="Закрытие">
                <Moment at={task.closure.closedAt} />
                {task.closure.closedBy !== null && `, ${task.closure.closedBy.name}`}. Причина: «
                {task.closure.reason}»
              </Detail>
            )}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Содержание</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[max-content_1fr]">
            <Detail term="Инициатор">{task.initiator.name}</Detail>
            <Detail term="Получатель">
              {task.recipient.name}{' '}
              <span className="text-muted-foreground">{task.recipient.code}</span>
            </Detail>
            <Detail term="Сумма">{formatAmount(task.amountKopecks)}</Detail>
            <Detail term="Назначение">
              <span className="break-words whitespace-pre-wrap">{task.purpose}</span>
            </Detail>
            <Detail term="Ключ операции">
              <span className="font-mono text-xs select-all">{task.operationKey}</span>
            </Detail>
            <Detail term="Создано">
              {formatDateTime(task.createdAt)}
              {task.separateTask && (
                <Badge variant="outline" className="ml-2">
                  отдельное задание
                </Badge>
              )}
            </Detail>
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
          <CardTitle>Журнал обмена</CardTitle>
          <CardDescription>Записей: {task.journal.length}</CardDescription>
        </CardHeader>
        <CardContent>
          <ExchangeJournal entries={task.journal} />
        </CardContent>
      </Card>
    </div>
  );
}

const NEXT_ACTION_LABELS = { attempt: 'попытка', status_query: 'запрос состояния' } as const;

/** Что система сделает сама: «попытка в 12:05», «идёт запрос состояния», «ничего». */
function NextAction({ task, fetchedAt }: { task: OperatorTaskCard; fetchedAt: number }) {
  const { nextAction } = task;
  if (nextAction === null) return <>ничего не запланировано</>;
  const what = NEXT_ACTION_LABELS[nextAction.kind];
  if (task.exchangeInProgress) return <>идёт {what}</>;
  if (Date.parse(nextAction.at) <= fetchedAt) return <>{what} сейчас</>;
  return (
    <>
      {what} <Moment at={nextAction.at} />
    </>
  );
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
    <Link to={operatorTaskPath(number)} className="underline underline-offset-4">
      {formatTaskNumber(number)}
    </Link>
  );
}

function TaskNotFound() {
  return (
    <div className="flex max-w-4xl flex-col items-start gap-3">
      <h1 className="text-xl font-semibold">Задание не найдено</h1>
      <Link to={routes.operator.tasks} className={buttonVariants({ variant: 'outline' })}>
        Ко всем заданиям
      </Link>
    </div>
  );
}

function TaskSkeleton() {
  return (
    <div className="flex max-w-4xl flex-col gap-4" aria-busy="true">
      <Skeleton className="h-7 w-64" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
