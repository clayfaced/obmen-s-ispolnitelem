import { cn } from 'cn';
import type { ReactNode } from 'react';

/**
 * Список «название — значение» в две колонки; на узком экране — одной. `compact` — плотнее
 * и в две колонки на любой ширине: подробности раскрытых строк таблиц и записей журнала.
 */
export function DetailList({
  compact = false,
  className,
  children,
}: {
  compact?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <dl
      className={cn(
        'grid text-sm',
        compact
          ? 'grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1'
          : 'gap-x-6 gap-y-3 sm:grid-cols-[max-content_minmax(0,1fr)]',
        className,
      )}
    >
      {children}
    </dl>
  );
}

/** Строка {@link DetailList}. */
export function Detail({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0 break-words text-pretty">{children}</dd>
    </>
  );
}
