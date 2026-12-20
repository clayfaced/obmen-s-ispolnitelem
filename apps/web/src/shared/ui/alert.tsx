import type * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

/**
 * Тон блока внимания: фон 5 % и рамка того же цвета. Его же берёт блок статуса карточки
 * инициатора, у которого своя раскладка.
 */
export const ALERT_TONE = {
  destructive: 'border-destructive/45 bg-destructive/5',
  warning: 'border-warning/50 bg-warning/5',
  success: 'border-success/45 bg-success/5',
} as const;

/**
 * Блоки внимания: тонированный фон 5 % и рамка того же цвета, значок слева, заголовок 600.
 * Красный — «Требуют моего действия», ошибки, риск; янтарный — предупреждение (текст
 * предупреждения тёмным янтарным, значок и рамка — янтарным); зелёный — только «Выполнено»
 * в карточке инициатора. Описание — чернилами: приглушённый текст на цветной
 * подложке теряет контраст. Тонированный блок — только где ждут действия или показан исход.
 */
const alertVariants = cva(
  "group/alert relative grid w-full gap-0.5 rounded-lg border px-3 py-2.5 text-left text-sm has-data-[slot=alert-action]:relative has-data-[slot=alert-action]:pr-18 has-[>svg]:grid-cols-[auto_1fr] has-[>svg]:gap-x-2 *:[svg]:row-span-2 *:[svg]:translate-y-0.5 *:[svg]:text-current *:[svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-card text-card-foreground',
        destructive: [
          ALERT_TONE.destructive,
          'text-foreground *:data-[slot=alert-description]:text-foreground *:data-[slot=alert-title]:text-destructive-ink *:[svg]:text-destructive',
        ],
        warning: [
          ALERT_TONE.warning,
          'text-foreground *:data-[slot=alert-description]:text-foreground *:data-[slot=alert-title]:text-warning-ink *:[svg]:text-warning',
        ],
        success: [
          ALERT_TONE.success,
          'text-foreground *:data-[slot=alert-description]:text-foreground *:data-[slot=alert-title]:text-success-ink *:[svg]:text-success',
        ],
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      role="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-title"
      className={cn(
        'font-semibold group-has-[>svg]/alert:col-start-2 [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground',
        className,
      )}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        'text-sm text-balance text-muted-foreground md:text-pretty [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground [&_p:not(:last-child)]:mb-4',
        className,
      )}
      {...props}
    />
  );
}

function AlertAction({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div data-slot="alert-action" className={cn('absolute top-2 right-2', className)} {...props} />
  );
}

export { Alert, AlertTitle, AlertDescription, AlertAction };
