import { mergeProps } from '@base-ui/react/merge-props';
import { useRender } from '@base-ui/react/use-render';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

/**
 * Плашки по DESIGN.md (Components → Плашки статусов): тонированная плашка 20 px, скругление
 * 6 px, подпись 12/500 цветом чернил исхода. Варианты по смыслу:
 * - `success` — «Выполнено»; `destructive` — «Отклонено» и другое красное;
 * - `secondary` — «Закрыто без подтверждения» (серая);
 * - `outline` и `default` — нейтральная: «Передаётся», «Принято исполнителем», прочие метки;
 * - `warning` — янтарная метка риска;
 * - `counter` — счётчик того, что требует действия: красная круглая плашка с белыми цифрами;
 * - `inverse` — прочий счётчик на тёмно-синей шапке: полупрозрачный белый.
 */
const NEUTRAL = 'bg-pending-tint text-pending-ink [a]:hover:bg-muted';

const badgeVariants = cva(
  'group/badge inline-flex h-5 w-fit shrink-0 items-center justify-center gap-1 overflow-hidden rounded-md border border-transparent px-2 text-xs font-medium whitespace-nowrap tabular-nums transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 aria-invalid:border-destructive aria-invalid:ring-destructive/20 [&>svg]:pointer-events-none [&>svg]:size-3!',
  {
    variants: {
      variant: {
        default: NEUTRAL,
        outline: NEUTRAL,
        secondary: 'bg-closed-tint text-closed-ink',
        destructive: 'bg-destructive-tint text-destructive-ink',
        success: 'bg-success-tint text-success-ink',
        warning: 'bg-warning/12 text-warning-ink',
        counter: 'min-w-5 rounded-full bg-counter px-1.5 text-counter-foreground',
        inverse: 'min-w-5 rounded-full bg-shell-foreground/16 px-1.5 text-shell-foreground',
        ghost: 'text-foreground hover:bg-muted',
        link: 'text-primary underline-offset-4 hover:underline',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

function Badge({
  className,
  variant = 'default',
  render,
  ...props
}: useRender.ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return useRender({
    defaultTagName: 'span',
    props: mergeProps<'span'>(
      {
        className: cn(badgeVariants({ variant }), className),
      },
      props,
    ),
    render,
    state: {
      slot: 'badge',
      variant,
    },
  });
}

export { Badge, badgeVariants };
