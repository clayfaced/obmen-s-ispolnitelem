import { type ReactElement, type ReactNode, useId, useRef, useState } from 'react';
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
 *
 * На сенсорном экране наведения нет, а Base UI не открывает подсказку касанием. Поэтому касание
 * элемента открывает подсказку, второе касание или касание вне неё — закрывает. Касание
 * ловится на `pointerup`: неактивная кнопка (`ActionButton`) гасит `pointerdown` и `click`,
 * а её причина на телефоне нужнее всего. Кнопка, которая что-то делает, делает это и при
 * касании — подсказка лишь открывается вместе с действием.
 */
export function Hint({ hint, children, side }: HintProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  // Была ли подсказка открыта, когда палец коснулся элемента: касание открытой подсказки
  // закрывает её — сама Base UI (по `pointerdown`) или здесь, если `pointerdown` погашен.
  const openAtPress = useRef(false);
  // Нажатие было касанием: за ним придёт `click`, который Base UI считает щелчком по элементу
  // и закрывает подсказку, только что открытую касанием.
  const touchPress = useRef(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        render={children}
        aria-describedby={id}
        onPointerDownCapture={() => {
          openAtPress.current = open;
        }}
        onPointerUp={(event) => {
          touchPress.current = event.pointerType !== 'mouse';
          if (touchPress.current) setOpen(!openAtPress.current);
        }}
        onClick={(event) => {
          if (!touchPress.current) return;
          touchPress.current = false;
          event.preventBaseUIHandler();
        }}
      />
      <TooltipContent side={side} className="text-sm">
        {hint}
      </TooltipContent>
      <span id={id} hidden>
        {hint}
      </span>
    </Tooltip>
  );
}
