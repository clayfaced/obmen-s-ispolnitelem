import type {
  ExecutorOperationSnapshot,
  ReconciledTaskSnapshot,
  ReconciliationMismatch,
} from '@obmen/contracts';
import { CircleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { ResolveInPlace } from '@/features/operator-action';
import { OperatorTaskLink } from '@/entities/task';
import { formatDateTime, formatPreciseDateTime, formatTaskNumber } from '@/shared/lib/format';
import { Alert, AlertTitle } from '@/shared/ui/alert';
import { buttonVariants } from '@/shared/ui/button';
import { CopyableKey } from '@/shared/ui/copyable-key';
import { Detail, DetailList } from '@/shared/ui/details';

interface MismatchDetailsProps {
  mismatch: ReconciliationMismatch;
  /** Открыта форма комментария. */
  resolving: boolean;
  /** Разбор отправляется. */
  pending: boolean;
  /** Почему последний разбор не выполнен; `null` — отказа нет. */
  refusal: string | null;
  onStartResolve: () => void;
  onResolve: (comment: string) => void;
  onCancel: () => void;
}

/**
 * Раскрытая строка: что случилось и чем грозит, обе стороны так, как их увидела сверка, ключ
 * операции, разбор и переход в карточку задания. Неразобранное расхождение отмечается
 * разобранным прямо здесь — комментарий вводится на месте, как у записи очереди в карточке
 * (вариант C этапа 6). После «Отмены» фокус возвращается на кнопку.
 */
export function MismatchDetails({
  mismatch,
  resolving,
  pending,
  refusal,
  onStartResolve,
  onResolve,
  onCancel,
}: MismatchDetailsProps) {
  const { record } = mismatch;
  // Расхождение ещё в очереди оператора: его можно отметить разобранным.
  const unresolved = record !== null && record.resolution === null;
  return (
    <div className="flex flex-col gap-3 py-1">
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
      <DetailList compact>
        <Detail term="Категория">{mismatch.categoryLabel}</Detail>
        <Detail term="Ключ операции">
          <CopyableKey value={mismatch.operationKey} label="Скопировать ключ операции" />
        </Detail>
        {record !== null &&
          (record.resolution === null ? (
            <Detail term="Разбор">не разобрано, в очереди оператора</Detail>
          ) : (
            <>
              <Detail
                term={mismatch.category === 'already_resolved' ? 'Разобрано ранее' : 'Разобрал'}
              >
                {record.resolution.by.name}, {formatPreciseDateTime(record.resolution.at)}
              </Detail>
              <Detail term="Комментарий">
                <span className="whitespace-pre-wrap">{record.resolution.comment}</span>
              </Detail>
            </>
          ))}
      </DetailList>
      <div className="flex flex-wrap gap-2">
        {unresolved && (
          <ResolveInPlace
            resolving={resolving}
            pending={pending}
            formClassName="w-full max-w-xl"
            onStart={onStartResolve}
            onSubmit={onResolve}
            onCancel={onCancel}
          />
        )}
        {!(unresolved && resolving) && mismatch.taskNumber !== null && (
          <OperatorTaskLink
            number={mismatch.taskNumber}
            backLabel="К запуску сверки"
            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
          >
            Карточка задания {formatTaskNumber(mismatch.taskNumber)}
          </OperatorTaskLink>
        )}
      </div>
      {refusal !== null && (
        <Alert variant="destructive" className="max-w-xl">
          <CircleAlertIcon />
          <AlertTitle className="whitespace-normal">{refusal}</AlertTitle>
        </Alert>
      )}
    </div>
  );
}

function OursFields({ ours }: { ours: ReconciledTaskSnapshot }) {
  return (
    <DetailList compact>
      <Detail term="Статус">{ours.statusLabel}</Detail>
      <Detail term="Состояние">{ours.techStateLabel}</Detail>
      {ours.receiptAt !== null && (
        <Detail term="Квитанция">{formatDateTime(ours.receiptAt)}</Detail>
      )}
      {ours.result !== null && (
        <Detail term="Результат">
          документ {ours.result.paymentDocument}, {formatDateTime(ours.result.executedAt)}
        </Detail>
      )}
      {ours.rejection !== null && <Detail term="Отказ">{ours.rejection.text}</Detail>}
    </DetailList>
  );
}

function TheirsFields({ theirs }: { theirs: ExecutorOperationSnapshot }) {
  return (
    <DetailList compact>
      <Detail term="Состояние">{theirs.stateLabel}</Detail>
      <Detail term="Зарегистрирована">{formatDateTime(theirs.registeredAt)}</Detail>
      <Detail term="Исполнений">
        {theirs.executionCount ?? <span className="text-muted-foreground">не сообщается</span>}
      </Detail>
      {theirs.result !== null && (
        <Detail term="Результат">
          документ {theirs.result.paymentDocument}, {formatDateTime(theirs.result.executedAt)}
        </Detail>
      )}
      {theirs.rejection !== null && <Detail term="Отказ">{theirs.rejection.text}</Detail>}
    </DetailList>
  );
}

function Side({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-1.5 rounded-lg border bg-card p-3"
    >
      <h3 className="font-semibold">{title}</h3>
      {children}
    </section>
  );
}
