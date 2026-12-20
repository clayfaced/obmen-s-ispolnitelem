import { cn } from 'cn';
import type { ComponentProps } from 'react';
import { Button } from '@/shared/ui/button';
import { Hint } from '@/shared/ui/hint';

type ActionButtonProps = Omit<
  ComponentProps<typeof Button>,
  'disabled' | 'focusableWhenDisabled'
> & {
  /** Почему действие сейчас недоступно; `null` — доступно. */
  unavailableReason: string | null;
};

/**
 * Кольцо фокуса контрастнее 3:1 на любом фоне карточки: кнопки действий стоят и на светлом,
 * и на цветном фоне.
 */
const FOCUS_RING =
  'focus-visible:border-transparent focus-visible:ring-0 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-foreground';

/**
 * Неактивность — цветом текста и пунктирной рамкой, а не прозрачностью всей кнопки:
 * так подпись читается и кольцо фокуса остаётся контрастным.
 */
const INACTIVE =
  'aria-disabled:cursor-not-allowed aria-disabled:border-dashed aria-disabled:border-muted-foreground/50 aria-disabled:bg-transparent aria-disabled:text-muted-foreground aria-disabled:opacity-100 aria-disabled:shadow-none aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground';

/**
 * Кнопка действия, которое бывает недоступно (решение этапа 6, PRODUCT.md): недоступная кнопка
 * не исчезает, остаётся в порядке Tab, а причина — в подсказке при наведении и по фокусу
 * и в `aria-describedby`. Нажатие недоступной кнопки ничего не делает.
 */
export function ActionButton({
  unavailableReason,
  variant,
  className,
  ...props
}: ActionButtonProps) {
  if (unavailableReason === null) {
    return <Button variant={variant} className={cn(FOCUS_RING, className)} {...props} />;
  }
  return (
    <Hint hint={unavailableReason}>
      <Button
        variant="outline"
        disabled
        focusableWhenDisabled
        className={cn(FOCUS_RING, INACTIVE, className)}
        {...props}
      />
    </Hint>
  );
}
