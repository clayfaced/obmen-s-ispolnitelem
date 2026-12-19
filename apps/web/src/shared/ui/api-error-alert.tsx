import { CircleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { ApiError } from '@/shared/api';
import { Alert, AlertAction, AlertTitle } from '@/shared/ui/alert';

/**
 * Ошибка запроса одной строкой: текст из ответа API `{ code, message }` — он уже по-русски.
 * `action` — например, кнопка «Повторить».
 */
export function ApiErrorAlert({ error, action }: { error: unknown; action?: ReactNode }) {
  const message = error instanceof ApiError ? error.message : 'Что-то пошло не так';
  return (
    <Alert variant="destructive">
      <CircleAlertIcon />
      <AlertTitle>{message}</AlertTitle>
      {action !== undefined && <AlertAction>{action}</AlertAction>}
    </Alert>
  );
}
