import { cn } from 'cn';
import { formatDateTime, formatShortDateTime } from '@/shared/lib/format';
import type { PathStation } from '../model/task-path';

/** Станция закрашивается за 200 мс, когда опрос приносит новый статус; без анимации — сразу. */
const MOTION =
  'transition-[background-color,border-color,box-shadow] duration-200 ease-out motion-reduce:transition-none';

function markClass({ state, tone }: PathStation): string {
  if (state === 'passed' && tone === 'done') return 'border-success bg-success';
  if (state === 'passed' && tone === 'rejected') return 'border-destructive bg-destructive';
  // Исход неизвестен: пунктирный круг, не закрашенный.
  if (state === 'passed' && tone === 'closed') return 'border-dashed border-closed-ink bg-card';
  if (state === 'passed') return 'border-foreground bg-foreground';
  if (state === 'current') return 'border-foreground bg-card ring-4 ring-foreground/12';
  return 'border-input bg-card';
}

/**
 * Путь задания одной линией (DESIGN.md, Signature Component, The One Line Rule): станции 16 px
 * одного размера, линия 2 px — чернилами до достигнутой станции, дальше — линией. Под станцией —
 * подпись и время события (14/500 и 13 px); `compact` — шапка карточки оператора: подписи 12 px
 * без времени. Станции и их состояния — из `initiatorTaskStations` или `operatorTaskStations`.
 */
export function TaskPath({
  stations,
  compact = false,
  className,
}: {
  stations: readonly PathStation[];
  compact?: boolean;
  className?: string;
}) {
  return (
    <ol
      aria-label="Путь задания"
      className={cn(
        'grid w-full',
        // Станции — равными колонками: на узком экране подписи переносятся, а не наезжают.
        // В компактном виде последняя колонка по подписи исхода: она в одну строку.
        compact
          ? 'max-w-[27rem] grid-cols-[minmax(0,1fr)_minmax(0,1fr)_max-content]'
          : 'max-w-2xl auto-cols-fr grid-flow-col',
        className,
      )}
    >
      {stations.map((station, index) => {
        const next = stations[index + 1];
        const muted = station.state === 'ahead' || station.state === 'skipped';
        return (
          <li
            key={station.id}
            aria-current={station.state === 'current' ? 'step' : undefined}
            className={cn(
              'relative flex min-w-0 flex-col gap-0.5 break-words hyphens-auto',
              next !== undefined && 'pr-3',
              compact ? 'pt-5' : 'pt-6',
            )}
          >
            {next !== undefined && (
              <span
                aria-hidden
                className={cn(
                  'absolute top-[7px] right-0 left-4 h-0.5',
                  MOTION,
                  next.state === 'ahead' ? 'bg-border' : 'bg-foreground',
                )}
              />
            )}
            <span
              aria-hidden
              className={cn(
                'absolute top-0 left-0 size-4 rounded-full border-2',
                MOTION,
                markClass(station),
              )}
            />
            <span
              className={cn(
                compact ? 'type-label' : 'text-sm',
                muted ? 'text-muted-foreground' : 'font-medium',
              )}
            >
              {station.label}
              {station.state === 'skipped' && <span className="sr-only"> — не было</span>}
            </span>
            {!compact && station.at !== null && (
              <time
                dateTime={station.at}
                title={formatDateTime(station.at)}
                className="type-table text-muted-foreground"
              >
                {formatShortDateTime(station.at)}
              </time>
            )}
          </li>
        );
      })}
    </ol>
  );
}
