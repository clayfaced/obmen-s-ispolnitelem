import { AUDIT_ACTION_LABELS, type AuditEntry, type Role } from '@obmen/contracts';
import type { ReactNode } from 'react';
import { formatPreciseDateTime, formatTextParts } from '@/shared/lib/format';
import { AuditObjectRef } from './AuditObjectRef';
import { actorName } from './journal-columns';

const ROLE_LABELS: Record<Role, string> = { operator: 'оператор', initiator: 'инициатор' };

/**
 * Раскрытая строка: запись целиком — суть и причина без обрезки, вид действия, объект со ссылкой,
 * версия карточки после действия и подробности, как их записало приложение.
 */
export function EntryDetails({ id, entry }: { id: string; entry: AuditEntry }) {
  return (
    <div id={id} className="grid gap-4 py-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <dl className="grid h-fit grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <Field term="Время">{formatPreciseDateTime(entry.at)}</Field>
        <Field term="Автор">
          {actorName(entry.actor)}
          {entry.actor !== null && (
            <span className="text-muted-foreground">, {ROLE_LABELS[entry.actor.role]}</span>
          )}
        </Field>
        <Field term="Вид действия">{AUDIT_ACTION_LABELS[entry.kind]}</Field>
        <Field term="Что сделано">{formatTextParts(entry.text)}</Field>
        {entry.reason !== null && (
          <Field term="Причина или комментарий">
            <span className="whitespace-pre-wrap">{entry.reason}</span>
          </Field>
        )}
        <Field term="Объект">
          <AuditObjectRef entry={entry} />
        </Field>
        {entry.taskVersion !== null && <Field term="Версия карточки">{entry.taskVersion}</Field>}
      </dl>
      {entry.details !== null && (
        <section aria-label="Подробности" className="min-w-0">
          <pre className="max-h-72 overflow-auto rounded-md border bg-background p-3 font-mono text-xs break-all whitespace-pre-wrap">
            {JSON.stringify(entry.details, null, 2)}
          </pre>
        </section>
      )}
    </div>
  );
}

function Field({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}
