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
 * Кнопка действия, которое бывает недоступно (решение этапа 6, PRODUCT.md): недоступная кнопка
 * не исчезает и остаётся в порядке Tab, а причина — в подсказке при наведении и по фокусу
 * и в `aria-describedby`. Нажатие недоступной кнопки ничего не делает. Вид недоступной — по
 * DESIGN.md: тот же вариант с цветами на 50 %, кольцо фокуса не бледнеет (см. `Button`).
 */
export function ActionButton({ unavailableReason, ...props }: ActionButtonProps) {
  if (unavailableReason === null) return <Button {...props} />;
  return (
    <Hint hint={unavailableReason}>
      <Button disabled focusableWhenDisabled {...props} />
    </Hint>
  );
}
