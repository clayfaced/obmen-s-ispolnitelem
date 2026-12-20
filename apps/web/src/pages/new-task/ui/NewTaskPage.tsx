import type { InitiatorTaskCard } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { CircleAlertIcon } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import {
  initiatorTaskCardQuery,
  parseTaskNumber,
  TaskCardSkeleton,
  TaskNotFound,
} from '@/entities/task';
import { ApiError } from '@/shared/api';
import { initiatorTaskPath, REPLACES_PARAM, routes } from '@/shared/config/routes';
import { formatTaskNumber } from '@/shared/lib/format';
import { Alert, AlertDescription, AlertTitle } from '@/shared/ui/alert';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { TaskForm } from './TaskForm';

/**
 * «Новое задание» — пустая форма. С параметром `replaces` — «Создать исправленное» (ADR-0011):
 * форма заполнена данными отклонённого задания, новое задание заменит его.
 */
export function NewTaskPage() {
  const [searchParams] = useSearchParams();
  const replaces = searchParams.get(REPLACES_PARAM);
  if (replaces === null) return <TaskForm key="new" replaced={null} />;
  const number = parseTaskNumber(replaces);
  if (number === null) return <ReplacedNotFound />;
  return <CorrectedTaskForm key={number} number={number} />;
}

/**
 * Форма исправленного задания: открывается, когда загружено отклонённое. Опроса нет: данные
 * формы берутся один раз, а если задание тем временем заменили в другой вкладке, сервер
 * откажет с понятной ошибкой.
 */
function CorrectedTaskForm({ number }: { number: number }) {
  const replaced = useQuery({
    ...initiatorTaskCardQuery(number),
    refetchInterval: false,
    refetchOnWindowFocus: false,
  });

  if (replaced.error instanceof ApiError && replaced.error.code === 'not_found') {
    return <ReplacedNotFound />;
  }
  if (replaced.isLoadingError) {
    return <ApiErrorAlert error={replaced.error} onRetry={() => void replaced.refetch()} />;
  }
  if (replaced.data === undefined) return <TaskCardSkeleton className="max-w-xl" />;
  if (!replaced.data.actionRequired) return <NotReplaceable task={replaced.data} />;
  return <TaskForm replaced={replaced.data} />;
}

function ReplacedNotFound() {
  return <TaskNotFound backTo={routes.initiator.tasks} backLabel="К моим заданиям" />;
}

/**
 * Исправленное задание создаётся только вместо своего «Отклонено» без замены — те же правила,
 * что проверяет сервер. Сюда приводит старая ссылка или вторая вкладка.
 */
function NotReplaceable({ task }: { task: InitiatorTaskCard }) {
  const opened = task.replacedByNumber ?? task.number;
  return (
    <Alert className="max-w-xl">
      <CircleAlertIcon />
      <AlertTitle>
        {task.replacedByNumber === null
          ? `Исправленное задание создаётся только вместо отклонённого, а задание ${formatTaskNumber(task.number)} — «${task.statusLabel}».`
          : `Задание ${formatTaskNumber(task.number)} уже заменено исправленным заданием ${formatTaskNumber(task.replacedByNumber)}.`}
      </AlertTitle>
      <AlertDescription>
        <Link to={initiatorTaskPath(opened)} className="underline underline-offset-4">
          Открыть задание {formatTaskNumber(opened)}
        </Link>
      </AlertDescription>
    </Alert>
  );
}
