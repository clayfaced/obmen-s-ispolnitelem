import { cn } from 'cn';
import type { LucideIcon } from 'lucide-react';
import { Hint } from '@/shared/ui/hint';

/**
 * Значок с подсказкой — пояснение, которое не нужно держать на экране (PRODUCT.md, «минимум
 * текста»). Значок — кнопка: подсказка открывается и по фокусу с клавиатуры, а экранный диктор
 * читает её текст описанием значка ({@link Hint}). `label` — что это за значок, `hint` — сама
 * подсказка.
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
  return (
    <Hint hint={hint}>
      <button
        type="button"
        aria-label={label}
        className={cn(
          'inline-flex size-6 shrink-0 items-center justify-center rounded-md outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50',
          className,
        )}
      >
        <Icon aria-hidden className="size-4" />
      </button>
    </Hint>
  );
}
