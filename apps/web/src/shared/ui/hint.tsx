import { type ReactElement, type ReactNode, useId } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip';

interface HintProps {
  /** Текст подсказки. */
  hint: ReactNode;
  /**
   * Один элемент, у которого подсказка: кнопка, ссылка или другой элемент, который получает
   * фокус с клавиатуры. Текст или значок без своего фокуса получает `tabIndex={0}` и видимое
   * кольцо фокуса: подсказка, которая открывается только наведением, нарушает PRODUCT.md.
   */
  children: ReactElement;
  side?: 'top' | 'right' | 'bottom' | 'left';
}

/**
 * Подсказка у элемента (PRODUCT.md, «Accessibility & Inclusion»): открывается при наведении
 * и по фокусу с клавиатуры, закрывается по Esc и не пропадает, пока указатель над ней.
 * Тот же текст всегда лежит в разметке скрытым и связан с элементом через `aria-describedby`:
 * экранный диктор прочтёт его как описание, даже когда подсказка закрыта. Задержка открытия —
 * общая, у `TooltipProvider` в оболочке приложения; следующая подсказка открывается сразу.
 */
export function Hint({ hint, children, side }: HintProps) {
  const id = useId();
  return (
    <Tooltip>
      <TooltipTrigger render={children} aria-describedby={id} />
      <TooltipContent side={side} className="text-sm">
        {hint}
      </TooltipContent>
      <span id={id} hidden>
        {hint}
      </span>
    </Tooltip>
  );
}
