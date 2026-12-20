import { cn } from 'cn';
import { CheckIcon, CircleAlertIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import { formatEventTime, formatTextParts } from '@/shared/lib/format';
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/shared/ui/alert';
import { Button } from '@/shared/ui/button';
import type { CardActionOutcome } from '../model/action-handlers';

/** Появление итога: только прозрачность — без сдвига колонки действий. */
const APPEAR = 'transition-opacity duration-200 ease-out starting:opacity-0';

/**
 * Итог последнего действия под кнопками (ADR-0013, F8): «сделано» — строкой на несколько секунд
 * (исполнитель не ответил на запрос состояния — та же строка со знаком внимания); «Задание
 * изменилось» — что изменилось, пока оператор решал (карточка уже свежая); отказ — объяснение.
 * Отказ и «Задание изменилось» остаются, пока оператор их не закроет.
 */
export function ActionOutcome({
  outcome,
  onDismiss,
}: {
  outcome: CardActionOutcome | null;
  onDismiss: () => void;
}) {
  const dismiss = (
    <AlertAction>
      <Button size="icon-sm" variant="ghost" aria-label="Закрыть" onClick={onDismiss}>
        <XIcon aria-hidden />
      </Button>
    </AlertAction>
  );
  return (
    <>
      {/* Живая область есть всегда: диктор прочтёт строку, когда она появится. */}
      <p role="status" className="sr-only">
        {outcome?.kind === 'done' ? outcome.text : ''}
      </p>
      {outcome?.kind === 'done' && (
        <p
          aria-hidden
          className={cn(
            'flex items-center gap-1.5',
            outcome.ok ? 'text-muted-foreground' : 'text-destructive',
            APPEAR,
          )}
        >
          {outcome.ok ? (
            <CheckIcon className="size-4 shrink-0" />
          ) : (
            <CircleAlertIcon className="size-4 shrink-0" />
          )}
          {outcome.text}
        </p>
      )}
      {outcome?.kind === 'changed' && (
        <Alert variant="warning" className={APPEAR}>
          <TriangleAlertIcon />
          <AlertTitle>Задание изменилось, действие не выполнено</AlertTitle>
          <AlertDescription>
            <p>Карточка обновлена. Проверьте её и решите снова.</p>
            {outcome.changes.length > 0 && (
              <ul aria-label="Что изменилось" className="flex flex-col gap-1">
                {outcome.changes.map((change) => (
                  <li key={change.id}>
                    <time dateTime={change.at} className="tabular-nums">
                      {formatEventTime(change.at)}
                    </time>{' '}
                    {change.actor !== null && <>{change.actor.name}: </>}
                    {formatTextParts(change.text)}
                  </li>
                ))}
              </ul>
            )}
          </AlertDescription>
          {dismiss}
        </Alert>
      )}
      {outcome?.kind === 'refused' && (
        <Alert variant="destructive" className={APPEAR}>
          <CircleAlertIcon />
          <AlertTitle>{outcome.message}</AlertTitle>
          {dismiss}
        </Alert>
      )}
    </>
  );
}
