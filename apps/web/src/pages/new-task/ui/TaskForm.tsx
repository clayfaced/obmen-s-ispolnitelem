import { zodResolver } from '@hookform/resolvers/zod';
import {
  alreadyReplacedDetailsSchema,
  type InitiatorTaskCard,
  PURPOSE_MAX_LENGTH,
  type Recipient,
  similarTaskDetailsSchema,
  submissionKeyReusedDetailsSchema,
  type TaskFormInput,
  type TaskFormOutput,
  taskFormSchema,
  type TaskRef,
  validationErrorDetailsSchema,
} from '@obmen/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CircleAlertIcon, CircleXIcon, InfoIcon, PlusIcon, TriangleAlertIcon } from 'lucide-react';
import { useState } from 'react';
import { Controller, type UseFormReturn, useForm } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { initiatorTaskCardQuery } from '@/entities/task';
import { ApiError, initiatorCountersQuery } from '@/shared/api';
import { initiatorTaskPath } from '@/shared/config/routes';
import { formatTaskNumber, inPhrase } from '@/shared/lib/format';
import { Alert, AlertDescription, AlertTitle } from '@/shared/ui/alert';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button } from '@/shared/ui/button';
import { Checkbox } from '@/shared/ui/checkbox';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '@/shared/ui/field';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@/shared/ui/input-group';
import { Spinner } from '@/shared/ui/spinner';
import { Textarea } from '@/shared/ui/textarea';
import { createTask } from '../api/create-task';
import { CORRECTED_TASK_TITLE, NEW_TASK_TITLE, NewTaskFrame } from './NewTaskFrame';
import { RecipientCombobox } from './RecipientCombobox';

type TaskForm = UseFormReturn<TaskFormInput, unknown, TaskFormOutput>;

/** Поля запроса API и поля формы: сумма в API — в копейках, в форме — в рублях. */
const FORM_FIELDS = {
  recipientId: 'recipientId',
  amountKopecks: 'amount',
  purpose: 'purpose',
} as const satisfies Record<string, keyof TaskFormInput>;

/** Сумма в поле формы: «1 250,00» — так её вводит человек, разряды через пробел. */
const amountInput = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Форма задания: получатель из справочника, сумма в рублях с копейками, назначение.
 * Ключ отправки создаётся при открытии формы и не меняется, пока форма открыта: повторная
 * отправка после сетевой ошибки отдаёт уже созданное задание, а не второе (ADR-0003).
 *
 * `replaced` — «Создать исправленное» (ADR-0011): форма заполнена данными отклонённого задания,
 * новое задание заменит его. Без него — «Новое задание» с пустой формой.
 */
export function TaskForm({ replaced }: { replaced: InitiatorTaskCard | null }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [submissionKey] = useState(() => crypto.randomUUID());
  const [recipient, setRecipient] = useState<Recipient | null>(replaced?.recipient ?? null);
  const [similarTask, setSimilarTask] = useState<TaskRef | null>(null);

  const form: TaskForm = useForm<TaskFormInput, unknown, TaskFormOutput>({
    resolver: zodResolver(taskFormSchema),
    mode: 'onTouched',
    defaultValues:
      replaced === null
        ? { amount: '', purpose: '', separateTask: false }
        : {
            recipientId: replaced.recipient.id,
            amount: amountInput.format(replaced.amountKopecks / 100),
            purpose: replaced.purpose,
            separateTask: false,
          },
  });

  const create = useMutation({
    mutationFn: (values: TaskFormOutput) =>
      createTask({
        submissionKey,
        recipientId: values.recipientId,
        amountKopecks: values.amount,
        purpose: values.purpose,
        separateTask: values.separateTask,
        replacesNumber: replaced?.number ?? null,
      }),
    onSuccess: (task) => {
      // Карточка открывается сразу с тем, что ответил сервер, без повторной загрузки.
      queryClient.setQueryData(initiatorTaskCardQuery(task.number).queryKey, task);
      void navigate(initiatorTaskPath(task.number), { replace: true });
      // Список, счётчик и заменённое задание («Заменено № …») — сразу, не ждать опроса.
      void queryClient.invalidateQueries({ queryKey: ['initiator-tasks'] });
      void queryClient.invalidateQueries({ queryKey: initiatorCountersQuery.queryKey });
      if (task.replacesNumber !== null) {
        void queryClient.invalidateQueries({
          queryKey: initiatorTaskCardQuery(task.replacesNumber).queryKey,
        });
      }
    },
    onError: (error) => {
      if (!(error instanceof ApiError)) return;
      if (error.code === 'similar_task_exists') {
        const details = similarTaskDetailsSchema.safeParse(error.details);
        if (details.success) setSimilarTask(details.data.similarTask);
      }
      if (error.code === 'validation_error') showServerIssues(form, error.details);
    },
  });

  /** Получатель или сумма изменились: прежнее похожее задание к форме больше не относится. */
  function contentChanged() {
    if (similarTask === null) return;
    setSimilarTask(null);
    form.setValue('separateTask', false);
  }

  return (
    <NewTaskFrame title={replaced === null ? NEW_TASK_TITLE : CORRECTED_TASK_TITLE}>
      {replaced !== null && <ReplacedTask task={replaced} />}
      {/* Форма — белый лист на поле; «Создать задание» — внизу слева в обоих видах формы. */}
      <form
        noValidate
        className="rounded-lg border bg-card p-4 sm:p-6"
        onSubmit={(event) => void form.handleSubmit((values) => create.mutate(values))(event)}
      >
        <FieldGroup>
          <Controller
            name="recipientId"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="recipient">Получатель</FieldLabel>
                <RecipientCombobox
                  id="recipient"
                  value={recipient}
                  onChange={(next) => {
                    setRecipient(next);
                    field.onChange(next?.id);
                    contentChanged();
                  }}
                  onBlur={field.onBlur}
                  invalid={fieldState.invalid}
                />
                <FieldError errors={[fieldState.error]} />
              </Field>
            )}
          />
          <Controller
            name="amount"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="amount">Сумма</FieldLabel>
                <InputGroup className="max-w-56">
                  <InputGroupInput
                    {...field}
                    onChange={(event) => {
                      field.onChange(event);
                      contentChanged();
                    }}
                    id="amount"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0,00"
                    aria-invalid={fieldState.invalid}
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupText>₽</InputGroupText>
                  </InputGroupAddon>
                </InputGroup>
                <FieldError errors={[fieldState.error]} />
              </Field>
            )}
          />
          <Controller
            name="purpose"
            control={form.control}
            render={({ field, fieldState }) => (
              <Field data-invalid={fieldState.invalid}>
                <FieldLabel htmlFor="purpose">Назначение</FieldLabel>
                <Textarea
                  {...field}
                  id="purpose"
                  rows={3}
                  aria-invalid={fieldState.invalid}
                  aria-describedby="purpose-length"
                />
                <FieldDescription id="purpose-length">
                  {field.value.length} из {PURPOSE_MAX_LENGTH} символов
                </FieldDescription>
                <FieldError errors={[fieldState.error]} />
              </Field>
            )}
          />

          {similarTask !== null && (
            <Alert variant="warning">
              <TriangleAlertIcon aria-hidden />
              <AlertTitle>Похожее задание уже есть</AlertTitle>
              <AlertDescription className="flex flex-col gap-3">
                <div>
                  Недавно вы создали{' '}
                  <Link
                    to={initiatorTaskPath(similarTask.number)}
                    target="_blank"
                    className="text-primary"
                  >
                    задание {formatTaskNumber(similarTask.number)}
                  </Link>{' '}
                  этому получателю на ту же сумму.
                </div>
                <Controller
                  name="separateTask"
                  control={form.control}
                  render={({ field }) => (
                    <Field orientation="horizontal">
                      <Checkbox
                        id="separate-task"
                        checked={field.value}
                        onCheckedChange={(checked) => field.onChange(checked)}
                      />
                      <FieldLabel htmlFor="separate-task" className="font-normal">
                        Это отдельное задание
                      </FieldLabel>
                    </Field>
                  )}
                />
              </AlertDescription>
            </Alert>
          )}

          {create.isError && !(create.error instanceof ApiError && handledInline(create.error)) && (
            <SubmitError error={create.error} />
          )}

          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
            После создания задание нельзя отменить или изменить. Проверьте данные.
          </p>
          <Button type="submit" className="self-start" disabled={create.isPending}>
            {create.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <PlusIcon data-icon="inline-start" />
            )}
            Создать задание
          </Button>
        </FieldGroup>
      </form>
    </NewTaskFrame>
  );
}

/**
 * Какое задание заменит исправленное — блоком статуса над формой, как в его карточке: красным,
 * потому что задание отклонено и ждёт действия инициатора (DESIGN.md, «Блоки внимания»). Блок не
 * объявляется сам: он часть страницы, а не ответ на действие.
 */
function ReplacedTask({ task }: { task: InitiatorTaskCard }) {
  return (
    <Alert variant="destructive" role="note">
      <CircleXIcon aria-hidden />
      <AlertTitle>
        Заменит отклонённое{' '}
        <Link to={initiatorTaskPath(task.number)} className="text-primary">
          задание {formatTaskNumber(task.number)}
        </Link>
      </AlertTitle>
      {task.rejection !== null && (
        <AlertDescription>Причина отказа: {inPhrase(task.rejection.text)}</AlertDescription>
      )}
    </Alert>
  );
}

/** Ошибки, которые форма показывает у полей или отметкой «Это отдельное задание». */
function handledInline(error: ApiError): boolean {
  return (
    error.code === 'similar_task_exists' ||
    (error.code === 'validation_error' &&
      validationErrorDetailsSchema.safeParse(error.details).success)
  );
}

/** Ошибки сервера по полям — к полям формы. */
function showServerIssues(form: TaskForm, details: unknown) {
  const parsed = validationErrorDetailsSchema.safeParse(details);
  if (!parsed.success) return;
  for (const issue of parsed.data.issues) {
    const key = issue.path[0];
    const field =
      typeof key === 'string' && key in FORM_FIELDS
        ? FORM_FIELDS[key as keyof typeof FORM_FIELDS]
        : undefined;
    if (field !== undefined) form.setError(field, { type: 'server', message: issue.message });
  }
}

function SubmitError({ error }: { error: unknown }) {
  if (error instanceof ApiError && error.code === 'network_error') {
    return (
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden />
        <AlertTitle>{error.message}</AlertTitle>
        <AlertDescription>
          Нажмите «Создать задание» ещё раз. Если задание уже создано, откроется оно — второе не
          появится.
        </AlertDescription>
      </Alert>
    );
  }
  if (error instanceof ApiError && error.code === 'action_unavailable') {
    // Отклонённое задание уже заменено — например, из другой вкладки.
    const details = alreadyReplacedDetailsSchema.safeParse(error.details);
    return (
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden />
        <AlertTitle>{error.message}</AlertTitle>
        {details.success && (
          <AlertDescription>
            <Link to={initiatorTaskPath(details.data.replacedBy.number)} className="text-primary">
              Открыть задание {formatTaskNumber(details.data.replacedBy.number)}
            </Link>
          </AlertDescription>
        )}
      </Alert>
    );
  }
  if (error instanceof ApiError && error.code === 'submission_key_reused') {
    const details = submissionKeyReusedDetailsSchema.safeParse(error.details);
    return (
      <Alert variant="destructive">
        <CircleAlertIcon aria-hidden />
        <AlertTitle>{error.message}</AlertTitle>
        {details.success && (
          <AlertDescription>
            <Link to={initiatorTaskPath(details.data.task.number)} className="text-primary">
              Открыть задание {formatTaskNumber(details.data.task.number)}
            </Link>
          </AlertDescription>
        )}
      </Alert>
    );
  }
  return <ApiErrorAlert error={error} />;
}
