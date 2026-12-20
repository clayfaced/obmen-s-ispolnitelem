import type { OpenQueueRecord, OperatorTaskCard } from '@obmen/contracts';
import { InfoIcon, ListTreeIcon, TriangleAlertIcon } from 'lucide-react';
import { useId, useRef } from 'react';
import { OPERATOR_ACTION_ICONS, ResolveForm } from '@/features/operator-action';
import { ActionButton } from '@/shared/ui/action-button';
import { Badge } from '@/shared/ui/badge';
import { Button } from '@/shared/ui/button';
import { IconHint } from '@/shared/ui/icon-hint';
import { reconciliationRecordPath } from '@/shared/config/routes';
import { Moment } from '@/shared/ui/moment';
import type { CardActionHandlers } from '../model/action-handlers';
import { entriesOfRecord } from '../model/journal-lines';
import { RunRef } from './RunRef';

/** Какая запись ждёт комментария: форма открыта у одной записи. */
export interface ResolvingRecord {
  /** Запись, у которой открыта форма; `null` — ни у какой. */
  id: string | null;
  change: (id: string | null) => void;
}

/**
 * «Требует разбора» — открытые записи очереди задания, первым в колонке справа. У записи первой
 * строкой риск основным цветом, ниже факты, полное описание — в подсказке (F5). «Показать
 * в журнале» ведёт к сведениям, из-за которых запись появилась (F24). «Отметить разобранным» —
 * у каждой записи, комментарий вводится под ней (F4, F10, F11).
 */
export function AttentionBlock({
  task,
  resolve,
  resolving,
  onShowInJournal,
}: {
  task: OperatorTaskCard;
  resolve: CardActionHandlers['resolve'];
  resolving: ResolvingRecord;
  onShowInJournal: (entryKeys: string[]) => void;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-3 rounded-lg border border-warning/50 bg-warning/5 p-3"
    >
      <h2 id={headingId} className="flex items-center gap-2 font-semibold">
        <TriangleAlertIcon className="size-4 text-warning" aria-hidden />
        Требует разбора
      </h2>
      <ul className="flex flex-col gap-3">
        {task.queueRecords.map((record) => (
          <li
            key={record.id}
            className="flex flex-col gap-1.5 border-t pt-3 first:border-t-0 first:pt-0"
          >
            <AttentionRecord
              task={task}
              record={record}
              resolve={resolve}
              resolving={resolving}
              onShowInJournal={onShowInJournal}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function AttentionRecord({
  task,
  record,
  resolve,
  resolving,
  onShowInJournal,
}: {
  task: OperatorTaskCard;
  record: OpenQueueRecord;
  resolve: CardActionHandlers['resolve'];
  resolving: ResolvingRecord;
  onShowInJournal: (entryKeys: string[]) => void;
}) {
  // Отмена формы возвращает фокус на кнопку, которая её открыла.
  const returnFocus = useRef(false);
  const journalKeys = entriesOfRecord(record, task.journal);
  const availability = task.actions.find((action) => action.action === 'resolve');
  const ResolveIcon = OPERATOR_ACTION_ICONS.resolve;

  return (
    <>
      <p className="font-medium">
        {record.critical && (
          <Badge variant="destructive" className="mr-1.5 align-text-bottom">
            Критично
          </Badge>
        )}
        {record.summary}
      </p>
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        <span>{record.kindLabel}</span>
        <span aria-hidden>·</span>
        <Moment at={record.createdAt} />
        <IconHint icon={InfoIcon} label="Подробнее" hint={record.description} />
      </p>
      {record.reconciliationRun !== null && (
        // Расхождение целиком — обе стороны, как их увидела сверка, — на странице запуска.
        <p className="text-xs text-muted-foreground">
          <RunRef
            run={record.reconciliationRun}
            to={reconciliationRecordPath(record.reconciliationRun.id, record.id)}
          />
        </p>
      )}
      {journalKeys.length > 0 && (
        <Button
          variant="link"
          size="sm"
          className="h-auto w-fit px-0"
          onClick={() => onShowInJournal(journalKeys)}
        >
          <ListTreeIcon data-icon="inline-start" aria-hidden />
          Показать в журнале
        </Button>
      )}
      {availability !== undefined &&
        (resolving.id === record.id ? (
          <ResolveForm
            pending={resolve.pending}
            onSubmit={(comment) => resolve.run(record.id, comment)}
            onCancel={() => {
              returnFocus.current = true;
              resolving.change(null);
            }}
          />
        ) : (
          <ActionButton
            ref={(button: HTMLButtonElement | null) => {
              if (button === null || !returnFocus.current) return;
              returnFocus.current = false;
              button.focus();
            }}
            variant="outline"
            size="sm"
            className="w-fit"
            unavailableReason={availability.reason}
            onClick={() => resolving.change(record.id)}
          >
            <ResolveIcon data-icon="inline-start" aria-hidden />
            {availability.label}…
          </ActionButton>
        ))}
    </>
  );
}
