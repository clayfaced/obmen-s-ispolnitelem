import { CircleAlertIcon } from 'lucide-react';
import { ApiError } from '@/shared/api';
import { Alert, AlertAction, AlertTitle } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';

/**
 * Ошибка запроса одной строкой: текст из ответа API `{ code, message }` — он уже по-русски.
 * `onRetry` — кнопка «Повторить» рядом с текстом.
 */
export function ApiErrorAlert({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const message = error instanceof ApiError ? error.message : 'Что-то пошло не так';
  return (
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>{message}</AlertTitle>
      {onRetry !== undefined && (
        <AlertAction>
          <Button size="sm" variant="outline" onClick={onRetry}>
            Повторить
          </Button>
        </AlertAction>
      )}
    </Alert>
  );
}
