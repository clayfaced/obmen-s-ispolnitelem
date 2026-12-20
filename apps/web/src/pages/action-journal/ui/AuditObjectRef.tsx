import { AUDIT_OBJECT_LABELS, type AuditEntry } from '@obmen/contracts';
import { Link } from 'react-router';
import { operatorTaskPath, routes } from '@/shared/config/routes';
import { formatTaskNumber } from '@/shared/lib/format';

const LINK = 'font-medium underline-offset-4 hover:underline';

/** Все неразобранные сообщения: там видно сообщение и его разбор. */
const UNPARSED_MESSAGES = `${routes.operator.unparsedMessages}?state=all`;

/**
 * Объект записи со ссылкой туда, где его видно: задание — карточка, сообщение исполнителя —
 * «Неразобранные сообщения» и карточка его задания, если оно есть. Новый объект (запуск сверки)
 * получает свою ветку со ссылкой на свою страницу.
 */
export function AuditObjectRef({ entry }: { entry: AuditEntry }) {
  switch (entry.object) {
    case 'task':
      return <TaskLink number={entry.taskNumber} />;
    case 'executor_message':
      return (
        <span className="flex flex-wrap items-baseline gap-x-1.5 whitespace-normal">
          <Link to={UNPARSED_MESSAGES} className={LINK}>
            {AUDIT_OBJECT_LABELS.executor_message}
          </Link>
          {entry.taskNumber !== null && <TaskLink number={entry.taskNumber} />}
        </span>
      );
    case 'queue_record':
      return (
        <span className="flex flex-wrap items-baseline gap-x-1.5 whitespace-normal">
          <span>{AUDIT_OBJECT_LABELS.queue_record}</span>
          <TaskLink number={entry.taskNumber} />
        </span>
      );
    case 'reconciliation_run':
      return <span>{AUDIT_OBJECT_LABELS.reconciliation_run}</span>;
  }
}

function TaskLink({ number }: { number: number | null }) {
  if (number === null) return null;
  return (
    <Link to={operatorTaskPath(number)} className={LINK}>
      {formatTaskNumber(number)}
    </Link>
  );
}
