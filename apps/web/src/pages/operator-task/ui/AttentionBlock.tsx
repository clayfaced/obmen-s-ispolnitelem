import type { OpenQueueRecord, OperatorTaskCard } from '@obmen/contracts';
import { InfoIcon, ListTreeIcon, TriangleAlertIcon } from 'lucide-react';
import { useId } from 'react';
import { ResolveInPlace } from '@/features/operator-action';
import { Alert, AlertDescription, AlertTitle } from '@/shared/ui/alert';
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
    // Блок внимания (DESIGN.md): янтарный тон 5 %, значок слева, заголовок тёмным янтарным.
    // Это раздел страницы, а не сообщение: роль `alert` заменена разделом с заголовком.
    <Alert
      variant="warning"
      role="region"
      aria-labelledby={headingId}
      className="gap-y-2 *:[svg]:translate-y-1"
    >
      <TriangleAlertIcon aria-hidden />
      <AlertTitle>
        <h2 id={headingId} className="type-section-title">
          Требует разбора
        </h2>
      </AlertTitle>
      <AlertDescription className="text-pretty [&_p:not(:last-child)]:mb-0">
        <ul className="flex flex-col gap-3">
          {task.queueRecords.map((record) => (
            <li
              key={record.id}
              className="flex flex-col gap-1.5 border-t border-warning/30 pt-3 first:border-t-0 first:pt-0"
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
      </AlertDescription>
    </Alert>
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
  const journalKeys = entriesOfRecord(record, task.journal);
  const availability = task.actions.find((action) => action.action === 'resolve');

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
      <p className="type-table-secondary flex flex-wrap items-center gap-x-1.5">
        <span>{record.kindLabel}</span>
        <span aria-hidden>·</span>
        <Moment at={record.createdAt} />
        <IconHint icon={InfoIcon} label="Подробнее" hint={record.description} />
      </p>
      {record.reconciliationRun !== null && (
        // Расхождение целиком — обе стороны, как их увидела сверка, — на странице запуска.
        <p className="type-table-secondary">
          <RunRef
            run={record.reconciliationRun}
            to={reconciliationRecordPath(record.reconciliationRun.id, record.id)}
          />
        </p>
      )}
      {/* Обе кнопки записи — второстепенные (DESIGN.md), строкой; форма разбора — на всю ширину (F4). */}
      <div className="mt-0.5 flex flex-wrap gap-2">
        {journalKeys.length > 0 && (
          <Button variant="secondary" size="sm" onClick={() => onShowInJournal(journalKeys)}>
            <ListTreeIcon data-icon="inline-start" aria-hidden />
            Показать в журнале
          </Button>
        )}
        {availability !== undefined && (
          <ResolveInPlace
            resolving={resolving.id === record.id}
            pending={resolve.pending}
            label={availability.label}
            unavailableReason={availability.reason}
            formClassName="w-full"
            onStart={() => resolving.change(record.id)}
            onSubmit={(comment) => resolve.run(record.id, comment)}
            onCancel={() => resolving.change(null)}
          />
        )}
      </div>
    </>
  );
}
