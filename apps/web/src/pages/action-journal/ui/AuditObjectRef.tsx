import { AUDIT_OBJECT_LABELS, type AuditEntry } from '@obmen/contracts';
import { OperatorTaskLink } from '@/entities/task';
import { reconciliationRunPath, routes } from '@/shared/config/routes';
import { formatTaskNumber } from '@/shared/lib/format';
import { TextLink, textLinkVariants } from '@/shared/ui/text-link';

/** Все неразобранные сообщения: там видно сообщение и его разбор. */
const UNPARSED_MESSAGES = `${routes.operator.unparsedMessages}?state=all`;

/**
 * Объект записи со ссылкой туда, где его видно: задание — карточка (а если его изменила сверка —
 * ещё и запуск сверки), сообщение исполнителя — «Неразобранные сообщения» и карточка его
 * задания, если оно есть, запись очереди — карточка задания и запуск сверки, если запись —
 * расхождение, запуск сверки — его страница.
 */
export function AuditObjectRef({ entry }: { entry: AuditEntry }) {
  switch (entry.object) {
    case 'task':
      return entry.reconciliationRunId === null ? (
        <TaskLink number={entry.taskNumber} />
      ) : (
        <span className="flex flex-wrap items-baseline gap-x-1.5 whitespace-normal">
          <TaskLink number={entry.taskNumber} />
          <RunLink id={entry.reconciliationRunId} />
        </span>
      );
    case 'executor_message':
      return (
        <span className="flex flex-wrap items-baseline gap-x-1.5 whitespace-normal">
          <TextLink to={UNPARSED_MESSAGES} className="font-medium">
            {AUDIT_OBJECT_LABELS.executor_message}
          </TextLink>
          {entry.taskNumber !== null && <TaskLink number={entry.taskNumber} />}
        </span>
      );
    case 'queue_record':
      return (
        <span className="flex flex-wrap items-baseline gap-x-1.5 whitespace-normal">
          <span>{AUDIT_OBJECT_LABELS.queue_record}</span>
          <TaskLink number={entry.taskNumber} />
          {entry.reconciliationRunId !== null && <RunLink id={entry.reconciliationRunId} />}
        </span>
      );
    case 'reconciliation_run':
      return <RunLink id={entry.reconciliationRunId} />;
  }
}

function TaskLink({ number }: { number: number | null }) {
  if (number === null) return null;
  return (
    <OperatorTaskLink
      number={number}
      backLabel="В журнал действий"
      className={textLinkVariants({ className: 'font-medium tabular-nums' })}
    >
      {formatTaskNumber(number)}
    </OperatorTaskLink>
  );
}

function RunLink({ id }: { id: string | null }) {
  if (id === null) return <span>{AUDIT_OBJECT_LABELS.reconciliation_run}</span>;
  return (
    <TextLink to={reconciliationRunPath(id)} className="font-medium">
      {AUDIT_OBJECT_LABELS.reconciliation_run}
    </TextLink>
  );
}
