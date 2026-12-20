import type { InitiatorTaskCard } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { CircleAlertIcon } from 'lucide-react';
import { useSearchParams } from 'react-router';
import { initiatorTaskCardQuery, parseTaskNumber, TaskNotFound } from '@/entities/task';
import { ApiError } from '@/shared/api';
import { initiatorTaskPath, REPLACES_PARAM, routes } from '@/shared/config/routes';
import { formatTaskNumber } from '@/shared/lib/format';
import { Alert, AlertDescription, AlertTitle } from '@/shared/ui/alert';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Skeleton } from '@/shared/ui/skeleton';
import { TextLink } from '@/shared/ui/text-link';
import { CORRECTED_TASK_TITLE, NewTaskFrame } from './NewTaskFrame';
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
    return (
      <NewTaskFrame title={CORRECTED_TASK_TITLE}>
        <ApiErrorAlert error={replaced.error} onRetry={() => void replaced.refetch()} />
      </NewTaskFrame>
    );
  }
  if (replaced.data === undefined) {
    return (
      <NewTaskFrame title={CORRECTED_TASK_TITLE}>
        {/* Заготовки блока отклонённого задания и листа формы: на белом, на поле их не видно. */}
        <div className="flex flex-col gap-4" aria-busy="true">
          <Skeleton className="h-16 w-full" />
          <div className="flex flex-col gap-5 rounded-lg border bg-card p-4 sm:p-6">
            {['recipient', 'amount', 'purpose'].map((key) => (
              <div key={key} className="flex flex-col gap-2">
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-8 w-full" />
              </div>
            ))}
            <Skeleton className="h-8 w-40" />
          </div>
        </div>
      </NewTaskFrame>
    );
  }
  if (!replaced.data.actionRequired) {
    return (
      <NewTaskFrame title={CORRECTED_TASK_TITLE}>
        <NotReplaceable task={replaced.data} />
      </NewTaskFrame>
    );
  }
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
    <Alert>
      <CircleAlertIcon aria-hidden />
      <AlertTitle>
        {task.replacedByNumber === null
          ? `Исправленное задание создаётся только вместо отклонённого, а задание ${formatTaskNumber(task.number)} — «${task.statusLabel}».`
          : `Задание ${formatTaskNumber(task.number)} уже заменено исправленным заданием ${formatTaskNumber(task.replacedByNumber)}.`}
      </AlertTitle>
      <AlertDescription>
        <TextLink to={initiatorTaskPath(opened)}>
          Открыть задание {formatTaskNumber(opened)}
        </TextLink>
      </AlertDescription>
    </Alert>
  );
}
