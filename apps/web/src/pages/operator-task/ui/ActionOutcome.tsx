import { cn } from 'cn';
import { CheckIcon, CircleAlertIcon, TriangleAlertIcon, XIcon } from 'lucide-react';
import { actorName, formatEventTime, formatTextParts } from '@/shared/lib/format';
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
            // Текст красным — чернилами исхода: красный значка для текста бледен (DESIGN.md).
            outcome.ok ? 'text-muted-foreground' : 'text-destructive-ink',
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
          <AlertDescription className="flex flex-col gap-1.5 text-pretty [&_p:not(:last-child)]:mb-0">
            {outcome.changes.length > 0 && (
              <>
                <p>Пока вы решали:</p>
                <ul aria-label="Что изменилось" className="flex flex-col gap-1">
                  {outcome.changes.map((change) => (
                    <li key={change.id}>
                      <time dateTime={change.at} className="tabular-nums">
                        {formatEventTime(change.at)}
                      </time>{' '}
                      <span className="font-medium">{actorName(change.actor)}:</span>{' '}
                      {formatTextParts(change.text)}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p>Карточка уже обновлена — проверьте её и решите снова.</p>
          </AlertDescription>
          {dismiss}
        </Alert>
      )}
      {outcome?.kind === 'refused' && (
        <Alert variant="destructive" className={APPEAR}>
          <CircleAlertIcon />
          {/* 422 — текст ядра, почему действие сейчас недоступно; сбой — что случилось. */}
          <AlertTitle>Действие не выполнено</AlertTitle>
          <AlertDescription>{outcome.message}</AlertDescription>
          {dismiss}
        </Alert>
      )}
    </>
  );
}
