import { zodResolver } from '@hookform/resolvers/zod';
import { useId } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '@/shared/ui/button';
import { Field, FieldError, FieldLabel } from '@/shared/ui/field';
import { Spinner } from '@/shared/ui/spinner';
import { Textarea } from '@/shared/ui/textarea';

/** Комментарий обязателен: после обрезки пробелов не пустой, не длиннее 1000 символов (спецификация, «API приложения»). */
const resolveFormSchema = z.object({
  comment: z
    .string()
    .trim()
    .min(1, 'Напишите, что выяснили и почему снимаете запись')
    .max(1000, 'Не длиннее 1000 символов'),
});

/**
 * Комментарий к «Отметить разобранным» прямо под записью, без диалога (решение этапа 6):
 * поле на всю ширину колонки с подписью, кнопки строкой ниже (F4, F11).
 */
export function ResolveRecordForm({
  pending,
  onSubmit,
  onCancel,
}: {
  pending: boolean;
  onSubmit: (comment: string) => void;
  onCancel: () => void;
}) {
  const fieldId = useId();
  const form = useForm<
    z.input<typeof resolveFormSchema>,
    unknown,
    z.output<typeof resolveFormSchema>
  >({
    resolver: zodResolver(resolveFormSchema),
    defaultValues: { comment: '' },
  });

  return (
    <form
      noValidate
      onSubmit={(event) => void form.handleSubmit(({ comment }) => onSubmit(comment))(event)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onCancel();
      }}
      className="flex flex-col gap-2"
    >
      <Controller
        control={form.control}
        name="comment"
        render={({ field, fieldState }) => (
          <Field data-invalid={fieldState.invalid || undefined}>
            <FieldLabel htmlFor={fieldId}>Комментарий к разбору</FieldLabel>
            <Textarea
              {...field}
              id={fieldId}
              autoFocus
              rows={3}
              aria-required
              aria-invalid={fieldState.invalid || undefined}
              className="bg-background"
            />
            <FieldError errors={[fieldState.error]} />
          </Field>
        )}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending && <Spinner data-icon="inline-start" />}
          Отметить разобранным
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Отмена
        </Button>
      </div>
    </form>
  );
}
