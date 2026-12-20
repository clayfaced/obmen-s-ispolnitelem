import type {
  ExecutorOperationSnapshot,
  ReconciledTaskSnapshot,
  ReconciliationMismatch,
} from '@obmen/contracts';
import { cn } from 'cn';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { operatorTaskPath } from '@/shared/config/routes';
import { formatDateTime, formatTaskNumber } from '@/shared/lib/format';
import { buttonVariants } from '@/shared/ui/button';

/**
 * Раскрытая строка: что случилось и чем грозит, обе стороны так, как их увидела сверка, ключ
 * операции и переход в карточку задания.
 */
export function MismatchDetails({
  id,
  mismatch,
}: {
  id: string;
  mismatch: ReconciliationMismatch;
}) {
  return (
    <div id={id} className="flex flex-col gap-3 py-1">
      <p className="max-w-prose whitespace-normal">{mismatch.description}</p>
      <div className="grid gap-4 md:grid-cols-2">
        <Side title="У нас">
          {mismatch.ours === null ? (
            <p className="text-muted-foreground">Задания с этим ключом операции нет</p>
          ) : (
            <OursFields ours={mismatch.ours} />
          )}
        </Side>
        <Side title="У исполнителя">
          {mismatch.theirs === null ? (
            <p className="text-muted-foreground">Такой операции нет</p>
          ) : (
            <TheirsFields theirs={mismatch.theirs} />
          )}
        </Side>
      </div>
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
        <Field term="Категория">{mismatch.categoryLabel}</Field>
        <Field term="Ключ операции">
          <span className="font-mono text-xs break-all">{mismatch.operationKey}</span>
        </Field>
      </dl>
      {mismatch.taskNumber !== null && (
        <Link
          to={operatorTaskPath(mismatch.taskNumber)}
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'self-start')}
        >
          Карточка задания {formatTaskNumber(mismatch.taskNumber)}
        </Link>
      )}
    </div>
  );
}

function OursFields({ ours }: { ours: ReconciledTaskSnapshot }) {
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      <Field term="Статус">{ours.statusLabel}</Field>
      <Field term="Состояние">{ours.techStateLabel}</Field>
      {ours.receiptAt !== null && <Field term="Квитанция">{formatDateTime(ours.receiptAt)}</Field>}
      {ours.result !== null && (
        <Field term="Результат">
          документ {ours.result.paymentDocument}, {formatDateTime(ours.result.executedAt)}
        </Field>
      )}
      {ours.rejection !== null && <Field term="Отказ">{ours.rejection.text}</Field>}
    </dl>
  );
}

function TheirsFields({ theirs }: { theirs: ExecutorOperationSnapshot }) {
  return (
    <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
      <Field term="Состояние">{theirs.stateLabel}</Field>
      <Field term="Зарегистрирована">{formatDateTime(theirs.registeredAt)}</Field>
      <Field term="Исполнений">
        {theirs.executionCount ?? <span className="text-muted-foreground">не сообщается</span>}
      </Field>
      {theirs.result !== null && (
        <Field term="Результат">
          документ {theirs.result.paymentDocument}, {formatDateTime(theirs.result.executedAt)}
        </Field>
      )}
      {theirs.rejection !== null && <Field term="Отказ">{theirs.rejection.text}</Field>}
    </dl>
  );
}

function Side({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-1.5 rounded-md border bg-background p-3"
    >
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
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
