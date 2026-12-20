import type { OperatorTaskCard } from '@obmen/contracts';
import { OperatorTaskLink } from '@/entities/task';
import { formatAmount, formatDateTime, formatTaskNumber } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { CopyableKey } from '@/shared/ui/copyable-key';
import { Detail, DetailList } from '@/shared/ui/details';
import { Moment } from '@/shared/ui/moment';
import { textLinkVariants } from '@/shared/ui/text-link';
import { RunRef } from './RunRef';

/**
 * «Что происходит»: что система сделает сама, с какого момента исполнитель недоступен,
 * последние применённые сведения и закрытие. `fetchedAt` — когда получены данные:
 * от него «попытка сейчас» и «попытка в 12:05».
 */
export function StateDetails({ task, fetchedAt }: { task: OperatorTaskCard; fetchedAt: number }) {
  return (
    <DetailList>
      <Detail term="Дальше">
        <NextAction task={task} fetchedAt={fetchedAt} />
      </Detail>
      {task.failingSince !== null && (
        <Detail term="Исполнитель недоступен">
          <Moment since={task.failingSince} />
        </Detail>
      )}
      {task.notFoundFinalAt !== null && (
        <Detail term="Ответ исполнителя">
          окончательно «такой операции нет» <Moment at={task.notFoundFinalAt} />
        </Detail>
      )}
      {task.receiptAt !== null && (
        <Detail term="Квитанция">
          получена <Moment at={task.receiptAt} />
        </Detail>
      )}
      {task.result !== null && (
        <>
          <Detail term="Результат">платёжный документ {task.result.paymentDocument}</Detail>
          <Detail term="Время исполнения">
            <time dateTime={task.result.executedAt}>{formatDateTime(task.result.executedAt)}</time>
          </Detail>
        </>
      )}
      {task.rejection !== null && (
        <Detail term="Отказ">
          {task.rejection.text} ({task.rejection.code})
        </Detail>
      )}
      {task.infoSourceLabel !== null && (
        <Detail term="Источник сведений">
          {task.infoSourceLabel}
          <AppliedByRun task={task} />
        </Detail>
      )}
      {task.closure !== null && (
        <Detail term="Закрытие">
          <Moment at={task.closure.closedAt} />
          {task.closure.closedBy !== null && `, ${task.closure.closedBy.name}`}. Причина: «
          {task.closure.reason}»
        </Detail>
      )}
    </DetailList>
  );
}

/** Последние применённые сведения получила сверка: её запуск и кто его начал (ADR-0014). */
function AppliedByRun({ task }: { task: OperatorTaskCard }) {
  if (task.infoSource !== 'reconciliation') return null;
  const applied = task.journal.findLast(
    (entry) => entry.type === 'info' && entry.verdict === 'applied',
  );
  if (applied?.type !== 'info' || applied.reconciliationRun === null) return null;
  return (
    <>
      {' · '}
      <RunRef run={applied.reconciliationRun} />
    </>
  );
}

const NEXT_ACTION_LABELS = { attempt: 'попытка', status_query: 'запрос состояния' } as const;

/**
 * Что система сделает сама: «попытка в 12:05:30», «идёт запрос состояния», «ничего». Срок —
 * с секундами: пауза автоповтора считается на секунды, и соседние попытки серии иначе выглядели
 * бы одновременными (журнал обмена тоже пишет время с секундами). У закрытого
 * задания после окончательного «такой операции нет» — «запросы состояния завершены» (ADR-0016).
 */
function NextAction({ task, fetchedAt }: { task: OperatorTaskCard; fetchedAt: number }) {
  const { nextAction } = task;
  if (nextAction === null) {
    return task.notFoundFinalAt === null ? (
      <>ничего не запланировано</>
    ) : (
      <>запросы состояния завершены</>
    );
  }
  const what = NEXT_ACTION_LABELS[nextAction.kind];
  if (task.exchangeInProgress) return <>идёт {what}</>;
  if (Date.parse(nextAction.at) <= fetchedAt) return <>{what} сейчас</>;
  return (
    <>
      {what} <Moment at={nextAction.at} precise />
    </>
  );
}

/** «Содержание» задания только для чтения. */
export function ContentDetails({ task }: { task: OperatorTaskCard }) {
  return (
    <DetailList>
      <Detail term="Инициатор">{task.initiator.name}</Detail>
      <Detail term="Получатель">
        {task.recipient.name} <span className="text-muted-foreground">{task.recipient.code}</span>
      </Detail>
      <Detail term="Сумма">{formatAmount(task.amountKopecks)}</Detail>
      <Detail term="Назначение">
        <span className="break-words whitespace-pre-wrap">{task.purpose}</span>
      </Detail>
      <Detail term="Ключ операции">
        <CopyableKey value={task.operationKey} label="Скопировать ключ операции" />
      </Detail>
      <Detail term="Создано">
        {formatDateTime(task.createdAt)}
        {task.separateTask && (
          <Badge variant="outline" className="ml-2">
            отдельное задание
          </Badge>
        )}
      </Detail>
      {task.replacesNumber !== null && (
        <Detail term="Заменяет">
          <TaskLink number={task.replacesNumber} from={task.number} />
        </Detail>
      )}
      {task.replacedByNumber !== null && (
        <Detail term="Заменено">
          <TaskLink number={task.replacedByNumber} from={task.number} />
        </Detail>
      )}
    </DetailList>
  );
}

/** Ссылка на связанное задание: «назад» его карточки вернёт в карточку `from`. */
function TaskLink({ number, from }: { number: number; from: number }) {
  return (
    <OperatorTaskLink
      number={number}
      backLabel={`К заданию ${formatTaskNumber(from)}`}
      className={textLinkVariants({ className: 'tabular-nums' })}
    >
      {formatTaskNumber(number)}
    </OperatorTaskLink>
  );
}
