import { RefreshCwOffIcon } from 'lucide-react';
import { ApiError } from '@/shared/api';
import { formatSince } from '@/shared/lib/format';

/**
 * Фоновое обновление не удалось: на экране остаются прежние данные, опрос продолжается сам.
 * Строка у заголовка страницы, причина — в подсказке. Когда данных ещё нет, вместо неё —
 * `ApiErrorAlert`. `updatedAt` — когда данные получены (`dataUpdatedAt` запроса).
 */
export function StaleDataNotice({ error, updatedAt }: { error: unknown; updatedAt: number }) {
  const reason = error instanceof ApiError ? error.message : 'Что-то пошло не так';
  return (
    <p
      role="status"
      title={`${reason}. Обновление продолжится, как только сервер ответит.`}
      className="flex items-center gap-1.5 text-sm text-muted-foreground"
    >
      <RefreshCwOffIcon className="size-4 shrink-0 text-destructive" aria-hidden />
      Данные не обновляются {formatSince(new Date(updatedAt).toISOString())}
      <span className="sr-only">. {reason}</span>
    </p>
  );
}
