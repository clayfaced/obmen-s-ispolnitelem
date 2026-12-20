import { Button as ButtonPrimitive } from '@base-ui/react/button';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';

/**
 * Кнопки по DESIGN.md (раздел Components → Кнопки):
 * - `default` — главная: синяя заливка, одна на экран или блок;
 * - `secondary` — второстепенная: тонированный синий с синими чернилами, без рамки;
 *   `outline` — то же самое (имя осталось от shadcn: им пользуются страницы этапа 6);
 * - `ghost` — тихая: чернила без фона, под указателем — подсветка;
 * - `destructive` — опасная: красный 10 % с красным текстом;
 * - `inverse` — на тёмно-синей шапке: белый 12 % с белым текстом;
 * - `field` — кнопка, которая открывает выбор значения (период): выглядит как поле ввода.
 *
 * Фокус — синяя рамка и кольцо 3 px синим 50 %; нажатие — сдвиг на 1 px вниз. Неактивная —
 * цвета на 50 % (а не прозрачность всей кнопки, чтобы кольцо фокуса не бледнело): с
 * `focusableWhenDisabled` она остаётся в порядке Tab, причина — в подсказке (`ActionButton`).
 * Подсветка под указателем у неактивной не меняется (`hover:not-data-disabled:`). Курсор (рука,
 * у неактивной — «нельзя») задаёт общее правило в `app/styles/index.css`: события указателя
 * неактивной кнопке нужны, иначе подсказка с причиной не откроется.
 */
const SECONDARY =
  'bg-secondary text-secondary-foreground hover:not-data-disabled:bg-[color-mix(in_oklch,var(--secondary),var(--secondary-foreground)_8%)] aria-expanded:bg-[color-mix(in_oklch,var(--secondary),var(--secondary-foreground)_8%)] data-disabled:bg-secondary/50 data-disabled:text-secondary-foreground/50';

const buttonVariants = cva(
  "group/button inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,translate] duration-150 outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 active:not-aria-[haspopup]:not-data-disabled:translate-y-px aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          'bg-primary text-primary-foreground hover:not-data-disabled:bg-[color-mix(in_oklch,var(--primary),var(--foreground)_18%)] data-disabled:bg-primary/50',
        secondary: SECONDARY,
        outline: SECONDARY,
        ghost:
          'text-foreground hover:not-data-disabled:bg-muted aria-expanded:bg-muted data-disabled:bg-transparent data-disabled:text-foreground/50',
        destructive:
          'bg-destructive/10 text-destructive-ink hover:not-data-disabled:bg-destructive/15 data-disabled:bg-destructive/5 data-disabled:text-destructive-ink/50',
        link: 'text-primary underline-offset-4 hover:not-data-disabled:underline data-disabled:text-primary/50 data-disabled:no-underline',
        inverse:
          'bg-shell-foreground/12 text-shell-foreground hover:not-data-disabled:bg-shell-foreground/20 focus-visible:border-shell-current focus-visible:ring-shell-current/50 data-disabled:text-shell-foreground/50',
        field:
          'border-input bg-card font-normal text-foreground hover:not-data-disabled:bg-muted aria-expanded:border-ring data-disabled:bg-muted data-disabled:text-foreground/50',
      },
      size: {
        default:
          'h-8 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2',
        xs: "h-6 gap-1 px-2 text-xs has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: "h-7 gap-1 px-2.5 text-[0.8125rem] has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
        lg: 'h-9 gap-1.5 px-3 has-data-[icon=inline-end]:pr-2.5 has-data-[icon=inline-start]:pl-2.5',
        icon: 'size-8',
        'icon-xs': "size-6 [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-7',
        'icon-lg': 'size-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
