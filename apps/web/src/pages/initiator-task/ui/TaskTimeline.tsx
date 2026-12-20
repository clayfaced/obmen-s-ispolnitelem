import type { TimelineEntry } from '@obmen/contracts';
import { cn } from 'cn';
import { formatDateTime, formatTextParts } from '@/shared/lib/format';

/** Хронология инициатора: новые события сверху, последнее выделено. */
export function TaskTimeline({ entries, labelId }: { entries: TimelineEntry[]; labelId: string }) {
  const newestFirst = entries.toReversed();
  return (
    <ol aria-labelledby={labelId} className="flex flex-col gap-4 border-l pl-5 text-sm">
      {newestFirst.map((entry, index) => (
        <li key={`${entry.at}-${entry.kind}`} className="relative flex flex-col gap-0.5">
          <span
            aria-hidden
            className={cn(
              'absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full border-2 border-card',
              index === 0 ? 'bg-foreground' : 'bg-muted-foreground/40',
            )}
          />
          <span className={cn(index === 0 && 'font-medium')}>{formatTextParts(entry.text)}</span>
          <time
            dateTime={entry.at}
            className="type-table-secondary text-muted-foreground tabular-nums"
          >
            {formatDateTime(entry.at)}
          </time>
        </li>
      ))}
    </ol>
  );
}
