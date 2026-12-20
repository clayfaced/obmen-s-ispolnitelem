import type { JournalEntry, Person } from '@obmen/contracts';
import {
  CircleUserIcon,
  CogIcon,
  FileWarningIcon,
  InboxIcon,
  type LucideIcon,
  SearchIcon,
  SendIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { formatPreciseDateTime, formatTextParts } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';

/**
 * Журнал обмена: попытки, запросы состояния, сведения исполнителя, неразобранные сообщения
 * и записи журнала действий одной хронологией. Новые записи сверху: оператору важнее,
 * что происходит сейчас.
 */
export function ExchangeJournal({ entries }: { entries: JournalEntry[] }) {
  return (
    <ol className="flex flex-col">
      {[...entries].reverse().map((entry) => (
        <li
          key={`${entry.type}-${entry.id}`}
          className="grid grid-cols-[auto_1fr] gap-x-3 border-b py-3 last:border-b-0 sm:grid-cols-[auto_11rem_1fr]"
        >
          <EntryIcon entry={entry} />
          <time
            dateTime={entry.at}
            className="col-start-2 text-sm text-muted-foreground tabular-nums sm:col-start-auto"
          >
            {formatPreciseDateTime(entry.at)}
          </time>
          <div className="col-start-2 flex min-w-0 flex-col gap-1 text-sm sm:col-start-auto">
            <EntryBody entry={entry} />
          </div>
        </li>
      ))}
    </ol>
  );
}

/** Автор действий, которые приложение сделало само. */
const SYSTEM = 'Система';

/** Иконка и подпись записи по её виду; у действий они зависят от автора. */
const ENTRY_MARKS: Record<
  Exclude<JournalEntry['type'], 'action'>,
  { icon: LucideIcon; label: string }
> = {
  attempt: { icon: SendIcon, label: 'Попытка' },
  status_query: { icon: SearchIcon, label: 'Запрос состояния' },
  info: { icon: InboxIcon, label: 'Сведения исполнителя' },
  message: { icon: FileWarningIcon, label: 'Сообщение исполнителя' },
};

function EntryIcon({ entry }: { entry: JournalEntry }) {
  const { icon: Icon, label } =
    entry.type === 'action'
      ? entry.actor === null
        ? { icon: CogIcon, label: SYSTEM }
        : { icon: CircleUserIcon, label: 'Действие человека' }
      : ENTRY_MARKS[entry.type];
  return (
    <span className="row-span-2 pt-0.5 text-muted-foreground sm:row-span-1" title={label}>
      <Icon className="size-4" aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

type InfoJournalEntry = Extract<JournalEntry, { type: 'info' }>;

/**
 * Отметка вердикта. Зелёное — только применённый результат: применённые квитанция и отказ
 * нейтральные, как их статусы (ADR-0004).
 */
function verdictVariant(entry: InfoJournalEntry) {
  if (entry.verdict === 'contradiction') return 'destructive';
  if (entry.verdict !== 'applied') return 'outline';
  return entry.kind === 'result' ? 'success' : 'secondary';
}

function EntryBody({ entry }: { entry: JournalEntry }) {
  switch (entry.type) {
    case 'attempt':
      return (
        <>
          <span className="font-medium">
            Попытка № {entry.attemptNumber}: {entry.outcomeLabel}
          </span>
          <Facts>
            <Fact term="Запуск">{entry.triggerLabel}</Fact>
            <Fact term="Срок действия">{formatPreciseDateTime(entry.expiresAt)}</Fact>
            {entry.outcomeAt !== null && (
              <Fact term="Исход">{formatPreciseDateTime(entry.outcomeAt)}</Fact>
            )}
            <Fact term="Идентификатор">
              <span className="font-mono text-xs select-all">{entry.id}</span>
            </Fact>
          </Facts>
          {entry.failureDetail !== null && <Detail>{entry.failureDetail}</Detail>}
          {entry.unparsedResponse !== null && (
            <Raw summary="Ответ как пришёл">{entry.unparsedResponse}</Raw>
          )}
        </>
      );
    case 'status_query':
      return (
        <>
          <span className="font-medium">Запрос состояния: {entry.outcomeLabel}</span>
          <Facts>
            <Fact term="Запрос">{actorName(entry.actor)}</Fact>
            <Fact term="Ответ">{formatPreciseDateTime(entry.finishedAt)}</Fact>
          </Facts>
          {entry.failureDetail !== null && <Detail>{entry.failureDetail}</Detail>}
          {entry.unparsedResponse !== null && (
            <Raw summary="Ответ как пришёл">{entry.unparsedResponse}</Raw>
          )}
        </>
      );
    case 'info':
      return (
        <>
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium">Сведения: {entry.kindLabel}</span>
            <Badge variant={verdictVariant(entry)}>{entry.verdictLabel}</Badge>
          </span>
          <Facts>
            <Fact term="Источник">{entry.sourceLabel}</Fact>
            <Fact term="№ сообщения">{entry.seq}</Fact>
            {entry.result !== null && (
              <>
                <Fact term="Платёжный документ">{entry.result.paymentDocument}</Fact>
                <Fact term="Время исполнения">
                  {formatPreciseDateTime(entry.result.executedAt)}
                </Fact>
              </>
            )}
            {entry.rejection !== null && (
              <Fact term="Отказ">
                {entry.rejection.text} ({entry.rejection.code})
              </Fact>
            )}
          </Facts>
          <Raw summary="Исходный вид">{JSON.stringify(entry.raw, null, 2)}</Raw>
        </>
      );
    case 'message':
      return (
        <>
          <span className="font-medium">Сообщение исполнителя: {entry.parseResultLabel}</span>
          {entry.resolution !== null && (
            <Detail>
              Разобрано: {entry.resolution.by.name}, {formatPreciseDateTime(entry.resolution.at)}. «
              {entry.resolution.comment}»
            </Detail>
          )}
          <Raw summary="Сообщение как пришло" open>
            {entry.body}
          </Raw>
        </>
      );
    case 'action':
      return (
        <>
          <span>
            <span className="font-medium">{actorName(entry.actor)}:</span>{' '}
            {formatTextParts(entry.text)}
          </span>
          {entry.reason !== null && <Detail>Причина: «{entry.reason}»</Detail>}
        </>
      );
  }
}

/** Автор записи; `null` — Система. */
function actorName(actor: Person | null): string {
  return actor?.name ?? SYSTEM;
}

function Facts({ children }: { children: ReactNode }) {
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">{children}</dl>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex gap-1">
      <dt>{term}:</dt>
      <dd className="text-foreground">{children}</dd>
    </div>
  );
}

function Detail({ children }: { children: ReactNode }) {
  return <p className="text-xs break-words text-muted-foreground">{children}</p>;
}

/** Текст как пришёл от исполнителя, под раскрывающейся строкой. */
function Raw({ summary, open, children }: { summary: string; open?: boolean; children: string }) {
  return (
    <details open={open} className="text-xs">
      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
        {summary}
      </summary>
      <pre className="mt-1 max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono break-all whitespace-pre-wrap">
        {children}
      </pre>
    </details>
  );
}
