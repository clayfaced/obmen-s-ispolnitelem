import { zodResolver } from '@hookform/resolvers/zod';
import { operatorReasonSchema } from '@obmen/contracts';
import { useId, useRef } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { formatTaskNumber } from '@/shared/lib/format';
import { Button } from '@/shared/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/shared/ui/dialog';
import { Field, FieldError, FieldLabel } from '@/shared/ui/field';
import { Spinner } from '@/shared/ui/spinner';
import { Textarea } from '@/shared/ui/textarea';
import type { ConsiderDoneDialog as ConsiderDoneDialogState } from '../model/action-handlers';

/** Причина обязательна: то же правило, что у API (схема из контрактов). */
const considerDoneFormSchema = z.object({ reason: operatorReasonSchema });

/**
 * «Считать выполненным…» (ADR-0008): последствия — до того, как оператор решит, причина —
 * обязательна. Кнопка названа словами заказчика, честность обеспечивают диалог и статус.
 */
export function ConsiderDoneDialog({
  taskNumber,
  dialog,
}: {
  taskNumber: number;
  dialog: ConsiderDoneDialogState;
}) {
  const reasonRef = useRef<HTMLTextAreaElement | null>(null);
  return (
    <Dialog open={dialog.open} onOpenChange={dialog.onOpenChange}>
      <DialogContent showCloseButton={false} initialFocus={reasonRef} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Считать выполненным {formatTaskNumber(taskNumber)}?</DialogTitle>
          {/* Последствия — главное в диалоге: чернилами, а не приглушённым текстом. */}
          <DialogDescription render={<div />} className="text-foreground">
            <ul className="flex list-disc flex-col gap-1 pl-5">
              <li>Инициатор увидит «Закрыто без подтверждения».</li>
              <li>В отчёт о выполнении задание не попадёт.</li>
              <li>
                Попытки прекратятся. Если исполнитель всё же проведёт выплату, задание станет
                «Выполнено» и вернётся в очередь.
              </li>
            </ul>
          </DialogDescription>
        </DialogHeader>
        <ReasonForm reasonRef={reasonRef} draft={dialog.draft} submit={dialog.submit} />
      </DialogContent>
    </Dialog>
  );
}

/** Форма живёт, пока диалог открыт: каждое открытие начинается с черновика причины. */
function ReasonForm({
  reasonRef,
  draft,
  submit,
}: {
  reasonRef: React.RefObject<HTMLTextAreaElement | null>;
  draft: string;
  submit: ConsiderDoneDialogState['submit'];
}) {
  const fieldId = useId();
  const form = useForm<
    z.input<typeof considerDoneFormSchema>,
    unknown,
    z.output<typeof considerDoneFormSchema>
  >({
    resolver: zodResolver(considerDoneFormSchema),
    defaultValues: { reason: draft },
  });

  return (
    <form
      noValidate
      onSubmit={(event) => void form.handleSubmit(({ reason }) => submit.run(reason))(event)}
      className="flex flex-col gap-4"
    >
      <Controller
        control={form.control}
        name="reason"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid || undefined}>
            <FieldLabel htmlFor={fieldId}>Причина</FieldLabel>
            <Textarea
              {...field}
              ref={(element) => {
                field.ref(element);
                reasonRef.current = element;
              }}
              id={fieldId}
              rows={3}
              aria-required
              aria-invalid={fieldState.invalid || undefined}
            />
            <FieldError errors={[fieldState.error]} />
          </Field>
        )}
      />
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="secondary" />}>Отмена</DialogClose>
        <Button type="submit" disabled={submit.pending}>
          {submit.pending && <Spinner data-icon="inline-start" />}
          Считать выполненным
        </Button>
      </DialogFooter>
    </form>
  );
}
