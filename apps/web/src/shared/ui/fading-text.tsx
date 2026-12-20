import { cn } from 'cn';
import { useLayoutEffect, useRef } from 'react';

const LINES = {
  1: 'whitespace-nowrap',
  2: 'max-h-[2lh] whitespace-normal',
} as const;

/**
 * Текст в одну или две строки: что не поместилось, гаснет к концу последней строки (утилита
 * `fade-overflow`). Многоточия нет: обрезанный текст отличается от целого затуханием. Гаснет
 * только текст, который не поместился, — короткий видно целиком и чётко. Целиком текст
 * показывают рядом: в раскрытой строке или в подсказке.
 */
export function FadingText({
  children,
  lines = 1,
  as: Element = 'span',
  className,
  title,
}: {
  children: string;
  lines?: keyof typeof LINES;
  /** `code` — для сырого текста: сообщение исполнителя как пришло. */
  as?: 'span' | 'code';
  className?: string;
  title?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  // Не поместился ли текст, видно только после раскладки: меряем при появлении, при смене
  // текста и при каждой смене ширины (окно, столбец).
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => {
      element.toggleAttribute(
        'data-overflowing',
        element.scrollWidth > element.clientWidth + 1 ||
          element.scrollHeight > element.clientHeight + 1,
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [children]);
  return (
    <Element
      ref={ref}
      data-slot="fading-text"
      title={title}
      className={cn('fade-overflow block', LINES[lines], className)}
    >
      {children}
    </Element>
  );
}
