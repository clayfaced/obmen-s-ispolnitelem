import { cn } from 'cn';
import type { LucideIcon } from 'lucide-react';
import { useId } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/shared/ui/tooltip';

/**
 * Значок с подсказкой — пояснение, которое не нужно держать на экране (PRODUCT.md, «минимум
 * текста»). Подсказка открывается при наведении и по фокусу с клавиатуры, закрывается Esc
 * и не пропадает, пока указатель над ней. Экранный диктор читает её текст описанием значка,
 * не открывая подсказку. `label` — что это за значок, `hint` — сама подсказка.
 */
export function IconHint({
  icon: Icon,
  label,
  hint,
  className,
}: {
  icon: LucideIcon;
  label: string;
  hint: string;
  className?: string;
}) {
  const hintId = useId();
  return (
    <Tooltip>
      <TooltipTrigger
        delay={200}
        aria-label={label}
        aria-describedby={hintId}
        className={cn(
          'inline-flex size-6 shrink-0 items-center justify-center rounded-md outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50',
          className,
        )}
      >
        <Icon aria-hidden className="size-4" />
      </TooltipTrigger>
      {/* Описание по aria-describedby читается и у скрытого элемента. */}
      <span id={hintId} hidden>
        {hint}
      </span>
      <TooltipContent className="text-sm">{hint}</TooltipContent>
    </Tooltip>
  );
}
