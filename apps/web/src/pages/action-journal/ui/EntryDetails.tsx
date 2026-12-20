import { AUDIT_ACTION_LABELS, type AuditEntry, type Role } from '@obmen/contracts';
import { actorName, formatPreciseDateTime, formatTextParts } from '@/shared/lib/format';
import { Detail, DetailList } from '@/shared/ui/details';
import { AuditObjectRef } from './AuditObjectRef';

const ROLE_LABELS: Record<Role, string> = { operator: 'оператор', initiator: 'инициатор' };

/**
 * Раскрытая строка: запись целиком — суть и причина без обрезки, вид действия, объект со ссылкой,
 * версия карточки после действия и подробности, как их записало приложение.
 */
export function EntryDetails({ entry }: { entry: AuditEntry }) {
  return (
    <div className="grid gap-4 py-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <DetailList compact className="h-fit">
        <Detail term="Время">{formatPreciseDateTime(entry.at)}</Detail>
        <Detail term="Автор">
          {actorName(entry.actor)}
          {entry.actor !== null && (
            <span className="text-muted-foreground">, {ROLE_LABELS[entry.actor.role]}</span>
          )}
        </Detail>
        <Detail term="Вид действия">{AUDIT_ACTION_LABELS[entry.kind]}</Detail>
        <Detail term="Что сделано">{formatTextParts(entry.text)}</Detail>
        {entry.reason !== null && (
          <Detail term="Причина или комментарий">
            <span className="whitespace-pre-wrap">{entry.reason}</span>
          </Detail>
        )}
        <Detail term="Объект">
          <AuditObjectRef entry={entry} />
        </Detail>
        {entry.taskVersion !== null && <Detail term="Версия карточки">{entry.taskVersion}</Detail>}
      </DetailList>
      {entry.details !== null && (
        <section aria-label="Подробности" className="min-w-0">
          <pre className="max-h-72 overflow-auto rounded-lg border bg-card p-3 type-table-secondary font-mono break-all whitespace-pre-wrap">
            {JSON.stringify(entry.details, null, 2)}
          </pre>
        </section>
      )}
    </div>
  );
}
