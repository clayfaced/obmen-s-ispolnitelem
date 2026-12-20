import type { InitiatorFact, InitiatorTaskCard } from '@obmen/contracts';
import { cn } from 'cn';
import { InfoIcon, TriangleAlertIcon } from 'lucide-react';
import {
  CreateCorrectedLink,
  initiatorTaskStations,
  TASK_STATUS_VISUAL,
  TaskPath,
} from '@/entities/task';
import {
  formatAmount,
  formatDateTime,
  formatTaskNumber,
  formatTextParts,
} from '@/shared/lib/format';
import { Alert, AlertDescription, AlertTitle } from '@/shared/ui/alert';
import { Detail, DetailList } from '@/shared/ui/details';
import { IconHint } from '@/shared/ui/icon-hint';

/**
 * Блок статуса — начало карточки (вариант A этапа 6): значок и статус крупно, «Ваше действие»,
 * пояснение, путь задания одной линией (DESIGN.md), предупреждение и факты. Блок — белый лист;
 * тонированный — только у «Выполнено» и у задания, которое ждёт действия инициатора. Заголовок страницы «№ 4165 · Отклонено» — внутри блока.
 * «Создать исправленное» — последним в блоке у задания, которое требует действия (ADR-0011).
 */
export function StatusBlock({ task, headingId }: { task: InitiatorTaskCard; headingId: string }) {
  const { icon: Icon, tone, text } = TASK_STATUS_VISUAL[task.status];
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        'flex flex-col gap-4 rounded-lg border bg-card p-4 sm:p-6',
        task.actionRequired && 'border-destructive/45 bg-destructive/5',
        task.status === 'done' && 'border-success/45 bg-success/5',
      )}
    >
      <div className="flex items-start gap-3 sm:gap-4">
        <Icon className={cn('mt-0.5 size-8 shrink-0 sm:size-9', tone)} aria-hidden />
        <div className="flex min-w-0 flex-col gap-1">
          {/* Значок подсказки — рядом с заголовком, а не в нём: иначе он вошёл бы в имя h1. */}
          <div className="flex items-start gap-1">
            <h1
              id={headingId}
              className="type-page-title font-semibold text-balance sm:type-card-title"
            >
              <span className="tabular-nums">{formatTaskNumber(task.number)}</span> ·{' '}
              <span className={text}>{task.statusLabel}</span>
            </h1>
            {task.statusHint !== null && (
              <IconHint
                icon={InfoIcon}
                label="Пояснение к статусу"
                hint={task.statusHint}
                className="mt-0.5 text-muted-foreground sm:mt-1"
              />
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            <span className="tabular-nums">{formatAmount(task.amountKopecks)}</span> ·{' '}
            {task.recipient.name}
          </p>
          <p
            className={cn(
              'text-sm',
              task.actionRequired ? 'font-semibold' : 'text-muted-foreground',
            )}
          >
            {task.actionLine}
          </p>
          {task.text.length > 0 && <p className="text-sm">{formatTextParts(task.text)}</p>}
        </div>
      </div>

      <TaskPath stations={initiatorTaskStations(task)} className="sm:ml-13" />

      {task.warning !== null && (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden />
          <AlertTitle className="font-semibold">{task.warning.text}</AlertTitle>
          {task.warning.facts.length > 0 && (
            <AlertDescription>
              {task.warning.facts.map((fact) => (
                <p key={fact.term}>
                  {fact.term}: <FactValue fact={fact} />
                </p>
              ))}
            </AlertDescription>
          )}
        </Alert>
      )}

      {task.facts.length > 0 && (
        <DetailList>
          {task.facts.map((fact) => (
            <Detail key={fact.term} term={fact.term}>
              <FactValue fact={fact} />
            </Detail>
          ))}
        </DetailList>
      )}

      {task.actionRequired && (
        <CreateCorrectedLink number={task.number} prominent className="self-start" />
      )}
    </section>
  );
}

function FactValue({ fact }: { fact: InitiatorFact }) {
  if (!('dateTime' in fact)) return fact.text;
  return <time dateTime={fact.dateTime}>{formatDateTime(fact.dateTime)}</time>;
}
