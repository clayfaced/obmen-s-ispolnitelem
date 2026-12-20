import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import type { ComponentProps } from 'react';
import { Link } from 'react-router';

/**
 * Ссылка — синим, как всё, что нажимается, и в строке таблицы тоже. Отдельно стоящая ссылка
 * (номер в строке, значение поля, «назад») подчёркивается под указателем; ссылка внутри фразы
 * (`inText`) подчёркнута всегда: цвет — не единственный её признак. Начертание задаёт место:
 * номера в таблицах — 500. Фокус с клавиатуры — кольцо, как у кнопок.
 */
export const textLinkVariants = cva(
  'rounded-sm text-primary underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
  {
    variants: {
      inText: { true: 'underline', false: 'hover:underline' },
    },
    defaultVariants: { inText: false },
  },
);

/** Ссылка внутри приложения с оформлением {@link textLinkVariants}. */
export function TextLink({
  inText,
  className,
  ...props
}: ComponentProps<typeof Link> & VariantProps<typeof textLinkVariants>) {
  return <Link className={cn(textLinkVariants({ inText }), className)} {...props} />;
}
