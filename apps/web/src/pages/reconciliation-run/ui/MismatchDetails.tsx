import type {
  ExecutorOperationSnapshot,
  ReconciledTaskSnapshot,
  ReconciliationMismatch,
} from '@obmen/contracts';
import { CircleAlertIcon } from 'lucide-react';
import { type ReactNode, useRef } from 'react';
import { Link } from 'react-router';
import { OPERATOR_ACTION_ICONS, ResolveForm } from '@/entities/operator-action';
import { operatorTaskPath } from '@/shared/config/routes';
import { formatDateTime, formatPreciseDateTime, formatTaskNumber } from '@/shared/lib/format';
import { Alert, AlertTitle } from '@/shared/ui/alert';
import { Button, buttonVariants } from '@/shared/ui/button';
import { Detail, DetailList } from '@/shared/ui/details';

const ResolveIcon = OPERATOR_ACTION_ICONS.resolve;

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
  const returnFocus = useRef(false);
  const { record } = mismatch;
  const open = record !== null && record.resolution === null;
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
          <span className="font-mono text-xs break-all">{mismatch.operationKey}</span>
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
      {open && resolving ? (
        <div className="max-w-xl">
          <ResolveForm
            pending={pending}
            onSubmit={onResolve}
            onCancel={() => {
              returnFocus.current = true;
              onCancel();
            }}
          />
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {open && (
            <Button
              ref={(button) => {
                if (button === null || !returnFocus.current) return;
                returnFocus.current = false;
                button.focus();
              }}
              variant="outline"
              size="sm"
              onClick={onStartResolve}
            >
              <ResolveIcon data-icon="inline-start" aria-hidden />
              Отметить разобранным…
            </Button>
          )}
          {mismatch.taskNumber !== null && (
            <Link
              to={operatorTaskPath(mismatch.taskNumber)}
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              Карточка задания {formatTaskNumber(mismatch.taskNumber)}
            </Link>
          )}
        </div>
      )}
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
      className="flex min-w-0 flex-col gap-1.5 rounded-md border bg-background p-3"
    >
      <h3 className="text-sm font-medium">{title}</h3>
      {children}
    </section>
  );
}
