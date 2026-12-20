import { RefreshCwIcon } from 'lucide-react';
import { POLL_INTERVAL_MS } from '@/shared/api';
import { formatEventTime } from '@/shared/lib/format';
import { Hint } from '@/shared/ui/hint';
import { StaleDataNotice } from '@/shared/ui/stale-data-notice';

interface FreshnessProps {
  /** Когда получены данные на экране (`dataUpdatedAt` запроса); `0` — ещё не получены. */
  updatedAt: number;
  /** Последнее фоновое обновление не удалось (`isRefetchError` запроса). */
  failed: boolean;
  error: unknown;
}

/**
 * Свежесть данных у заголовка страницы, которая опрашивает сервер: время последнего обновления,
 * а если обновление не удалось — {@link StaleDataNotice}. Время меняется само при каждом опросе,
 * без анимации и без объявлений для экранного диктора: страница обновляется раз в 5 секунд.
 * Строка в порядке Tab: подсказка «Обновляется само…» открывается и с клавиатуры.
 */
export function Freshness({ updatedAt, failed, error }: FreshnessProps) {
  if (failed) return <StaleDataNotice error={error} updatedAt={updatedAt} />;
  if (updatedAt === 0) return null;
  const time = new Date(updatedAt).toISOString();
  return (
    <Hint hint={`Обновляется само раз в ${POLL_INTERVAL_MS / 1000} секунд`}>
      <p
        tabIndex={0}
        className="flex items-center gap-1.5 rounded-sm text-sm text-muted-foreground outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-foreground"
      >
        <RefreshCwIcon className="size-3.5 shrink-0" aria-hidden />
        <span>
          Обновлено в <time dateTime={time}>{formatEventTime(time, new Date(updatedAt))}</time>
        </span>
      </p>
    </Hint>
  );
}
