import type { JournalEntry, Person } from '@obmen/contracts';
import { cn } from 'cn';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CircleUserIcon,
  CogIcon,
  FileWarningIcon,
  InboxIcon,
  type LucideIcon,
  SearchIcon,
  SendIcon,
} from 'lucide-react';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { formatEventTime, formatPreciseDateTime, formatTextParts } from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { ToggleGroup, ToggleGroupItem } from '@/shared/ui/toggle-group';
import {
  type JournalKind,
  type JournalLine,
  journalEntryKey,
  journalLines,
  journalLinesOfKind,
} from '../model/journal-lines';
import { RunRef } from './RunRef';

/** Записи, к которым перешли из блока «Требует разбора»; `token` — новый переход. */
export interface JournalFocus {
  keys: readonly string[];
  token: number;
}

type Filter = JournalKind | 'all';

const FILTERS: ReadonlyArray<{ value: Filter; label: string }> = [
  { value: 'all', label: 'Всё' },
  { value: 'attempt', label: 'Попытки' },
  { value: 'status_query', label: 'Запросы состояния' },
  { value: 'info', label: 'Сведения' },
  { value: 'message', label: 'Сообщения' },
  { value: 'action', label: 'Действия' },
];

/** Автор действий, которые приложение сделало само. */
const SYSTEM = 'Система';

/**
 * Журнал обмена — центр карточки (вариант C этапа 6): попытки, запросы состояния, сведения
 * исполнителя, неразобранные сообщения и действия одной хронологией, новые сверху. Однообразные
 * записи подряд свёрнуты в серию с подписью по содержанию (F20, F21); при выбранном виде записей
 * свёртки нет (F22). Запись раскрывается: подписанные поля, время в поясе браузера, исходный вид —
 * у сведений и сообщений исполнителя (F23).
 */
export function ExchangeJournal({
  entries,
  focus,
}: {
  entries: readonly JournalEntry[];
  focus: JournalFocus | null;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [shownFocus, setShownFocus] = useState<number | null>(null);
  const headingId = useId();
  const listRef = useRef<HTMLOListElement>(null);

  // Переход из «Требует разбора»: показать все записи, к нужной — прокрутить и поставить фокус.
  if (focus !== null && focus.token !== shownFocus) {
    setShownFocus(focus.token);
    setFilter('all');
  }
  useEffect(() => {
    const first = focus?.keys[0];
    if (first === undefined) return;
    const target = listRef.current?.querySelector<HTMLElement>(
      `[data-entry="${CSS.escape(first)}"] button`,
    );
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'center' });
  }, [focus]);

  const lines = useMemo(
    () => (filter === 'all' ? journalLines(entries) : journalLinesOfKind(entries, filter)),
    [entries, filter],
  );
  const counts = useMemo(() => {
    const result: Record<Filter, number> = {
      all: entries.length,
      attempt: 0,
      status_query: 0,
      info: 0,
      message: 0,
      action: 0,
    };
    for (const entry of entries) result[entry.type] += 1;
    return result;
  }, [entries]);
  const highlighted = useMemo(() => new Set(focus?.keys ?? []), [focus]);

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id={headingId} className="font-semibold">
          Журнал обмена
        </h2>
        <ToggleGroup
          aria-label="Вид записей"
          value={[filter]}
          onValueChange={(value: string[]) => setFilter((value[0] as Filter | undefined) ?? 'all')}
          size="sm"
          variant="outline"
          className="flex-wrap"
        >
          {FILTERS.map((item) => (
            <ToggleGroupItem
              key={item.value}
              value={item.value}
              className={cn(counts[item.value] === 0 && 'text-muted-foreground')}
            >
              {item.label}
              <span className="text-muted-foreground tabular-nums">{counts[item.value]}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {lines.length === 0 ? (
        <p className="rounded-lg border px-3 py-6 text-center text-sm text-muted-foreground">
          Записей этого вида нет
        </p>
      ) : (
        <ol ref={listRef} aria-labelledby={headingId} className="rounded-lg border">
          {lines.map((line) => (
            <li key={line.key} className="border-b last:border-b-0">
              {line.kind === 'entry' ? (
                <EntryRow entry={line.entry} highlighted={highlighted.has(line.key)} />
              ) : (
                <SeriesRow line={line} />
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const ROW_GRID =
  'grid w-full grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-3 gap-y-0.5 px-3 py-2 text-left text-sm sm:grid-cols-[1rem_8.5rem_minmax(0,1fr)]';

const ROW_FOCUS =
  'outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-foreground';

/** Серия: одна строка с подписью по содержанию; раскрывается в свои записи. */
function SeriesRow({ line }: { line: Extract<JournalLine, { kind: 'series' }> }) {
  const [open, setOpen] = useState(false);
  const newest = line.entries[0];
  const oldest = line.entries[line.entries.length - 1];
  if (newest === undefined || oldest === undefined) return null;
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div className={cn(line.quiet && 'bg-muted/30')}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(ROW_GRID, ROW_FOCUS, 'hover:bg-muted/50')}
      >
        <Chevron className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
        <EventTime iso={newest.at} />
        <span className="col-start-2 flex min-w-0 flex-wrap items-center gap-x-2 sm:col-start-auto">
          <span className={cn('font-medium', line.quiet && 'text-muted-foreground')}>
            {line.label}
          </span>
          <span className="text-muted-foreground">
            с <EventTime iso={oldest.at} bare />
          </span>
          {line.quiet && (
            <Badge variant="outline" className="text-muted-foreground">
              без новостей
            </Badge>
          )}
        </span>
      </button>
      {open && (
        <ol className="border-t bg-background">
          {line.entries.map((entry) => (
            <li key={journalEntryKey(entry)} className="border-b last:border-b-0">
              <EntryRow entry={entry} highlighted={false} nested />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

const ENTRY_ICONS: Record<Exclude<JournalEntry['type'], 'action'>, LucideIcon> = {
  attempt: SendIcon,
  status_query: SearchIcon,
  info: InboxIcon,
  message: FileWarningIcon,
};

/** Иконка записи; у действий — по автору: человек или Система. */
function EntryIcon({ entry }: { entry: JournalEntry }) {
  const className = 'mt-0.5 size-4 text-muted-foreground';
  if (entry.type !== 'action') {
    const Icon = ENTRY_ICONS[entry.type];
    return <Icon className={className} aria-hidden />;
  }
  return entry.actor === null ? (
    <CogIcon className={className} aria-hidden />
  ) : (
    <CircleUserIcon className={className} aria-hidden />
  );
}

/** Запись журнала: строка с сутью; раскрывается в подписанные поля. */
function EntryRow({
  entry,
  highlighted,
  nested = false,
}: {
  entry: JournalEntry;
  highlighted: boolean;
  nested?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  return (
    <div
      data-entry={journalEntryKey(entry)}
      className={cn(
        highlighted && 'bg-muted shadow-[inset_3px_0_0_var(--color-foreground)]',
        nested && 'pl-4',
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        onClick={() => setOpen(!open)}
        className={cn(ROW_GRID, ROW_FOCUS, 'hover:bg-muted/40')}
      >
        <EntryIcon entry={entry} />
        <EventTime iso={entry.at} />
        <span className="col-start-2 min-w-0 sm:col-start-auto">
          <EntrySummary entry={entry} />
        </span>
      </button>
      {open && (
        <div id={detailsId} className="px-3 pb-3 sm:pl-[calc(1rem+8.5rem+2.25rem)]">
          <EntryDetails entry={entry} />
        </div>
      )}
    </div>
  );
}

/** Время события: сегодня — только время, иначе и дата; полное — в разметке. */
function EventTime({ iso, bare = false }: { iso: string; bare?: boolean }) {
  return (
    <time
      dateTime={iso}
      className={cn(!bare && 'text-muted-foreground tabular-nums')}
      title={formatPreciseDateTime(iso)}
    >
      {formatEventTime(iso)}
    </time>
  );
}

/** Суть записи одной строкой. У сведений видна суть итога: документ или текст отказа (F24). */
function EntrySummary({ entry }: { entry: JournalEntry }) {
  switch (entry.type) {
    case 'attempt':
      return (
        <>
          <span className={cn(entry.trigger !== 'system' && 'font-medium')}>
            Попытка № {entry.attemptNumber}: {entry.outcomeLabel}
          </span>
          {entry.trigger !== 'system' && <Muted>{entry.triggerLabel}</Muted>}
          {entry.failureDetail !== null && <Muted>{entry.failureDetail}</Muted>}
        </>
      );
    case 'status_query':
      return (
        <>
          <span className={cn(entry.actor !== null && 'font-medium')}>
            Запрос состояния: {entry.outcomeLabel}
          </span>
          {entry.actor !== null && <Muted>{entry.actor.name}</Muted>}
        </>
      );
    case 'info':
      return (
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={cn(entry.verdict === 'contradiction' && 'font-medium')}>
            Сведения: {entry.kindLabel}
            {outcomeGist(entry)}
          </span>
          <Badge variant={verdictVariant(entry)}>{entry.verdictLabel}</Badge>
          <span className="text-muted-foreground">{entry.sourceLabel}</span>
        </span>
      );
    case 'message':
      return <span>Сообщение исполнителя: {entry.parseResultLabel}</span>;
    case 'action':
      return (
        <>
          <span className={cn(entry.actor !== null && 'font-medium')}>
            {actorName(entry.actor)}:
          </span>{' '}
          {formatTextParts(entry.text)}
          {/* Причина, которой ещё нет в самом тексте (F40). */}
          {entry.reason !== null && !formatTextParts(entry.text).includes(entry.reason) && (
            <Muted>«{entry.reason}»</Muted>
          )}
          {entry.reconciliationRun !== null && (
            <Muted>сверку запустил {entry.reconciliationRun.startedBy.name}</Muted>
          )}
        </>
      );
  }
}

type InfoEntry = Extract<JournalEntry, { type: 'info' }>;

/** «, документ 104113» или « — получатель заблокирован». */
function outcomeGist(entry: InfoEntry): string {
  if (entry.result !== null) return `, документ ${entry.result.paymentDocument}`;
  if (entry.rejection !== null) return ` — ${entry.rejection.text}`;
  return '';
}

/**
 * Отметка вердикта. Зелёное — только применённый результат: применённые квитанция и отказ
 * нейтральные, как их статусы (ADR-0004).
 */
function verdictVariant(entry: InfoEntry) {
  if (entry.verdict === 'contradiction') return 'destructive';
  if (entry.verdict !== 'applied') return 'outline';
  return entry.kind === 'result' ? 'success' : 'secondary';
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground"> · {children}</span>;
}

/** Раскрытая запись: поля по-русски, время в поясе браузера (F23). */
function EntryDetails({ entry }: { entry: JournalEntry }) {
  switch (entry.type) {
    case 'attempt':
      return (
        <Fields>
          <Field term="Запуск">{entry.triggerLabel}</Field>
          <Field term="Записана">{formatPreciseDateTime(entry.at)}</Field>
          <Field term="Срок действия">{formatPreciseDateTime(entry.expiresAt)}</Field>
          <Field term="Исход">
            {entry.outcomeLabel}
            {entry.outcomeAt !== null && `, ${formatPreciseDateTime(entry.outcomeAt)}`}
          </Field>
          {entry.failureDetail !== null && <Field term="Подробность">{entry.failureDetail}</Field>}
          <Field term="Идентификатор попытки">
            <span className="font-mono text-xs break-all select-all">{entry.id}</span>
          </Field>
          {entry.unparsedResponse !== null && (
            <Field term="Ответ как пришёл">
              <Raw>{entry.unparsedResponse}</Raw>
            </Field>
          )}
        </Fields>
      );
    case 'status_query':
      return (
        <Fields>
          <Field term="Запросил">{actorName(entry.actor)}</Field>
          <Field term="Запрос">{formatPreciseDateTime(entry.at)}</Field>
          <Field term="Ответ">{formatPreciseDateTime(entry.finishedAt)}</Field>
          <Field term="Исход">{entry.outcomeLabel}</Field>
          {entry.failureDetail !== null && <Field term="Подробность">{entry.failureDetail}</Field>}
          {entry.unparsedResponse !== null && (
            <Field term="Ответ как пришёл">
              <Raw>{entry.unparsedResponse}</Raw>
            </Field>
          )}
        </Fields>
      );
    case 'info':
      return (
        <Fields>
          <Field term="Сведения">{entry.kindLabel}</Field>
          <Field term="Вердикт">{entry.verdictLabel}</Field>
          <Field term="Источник">{entry.sourceLabel}</Field>
          <Field term="Номер сообщения">{entry.seq}</Field>
          {entry.result !== null && (
            <>
              <Field term="Платёжный документ">{entry.result.paymentDocument}</Field>
              <Field term="Время исполнения">
                {formatPreciseDateTime(entry.result.executedAt)}
              </Field>
            </>
          )}
          {entry.rejection !== null && (
            <Field term="Отказ">
              {entry.rejection.text} ({entry.rejection.code})
            </Field>
          )}
          <Field term="Получено">{formatPreciseDateTime(entry.at)}</Field>
          {entry.reconciliationRun !== null && (
            <Field term="Запуск сверки">
              <RunRef run={entry.reconciliationRun} />
            </Field>
          )}
          <Field term="Исходный вид">
            <Raw>{JSON.stringify(entry.raw, null, 2)}</Raw>
          </Field>
        </Fields>
      );
    case 'message':
      return (
        <Fields>
          <Field term="Получено">{formatPreciseDateTime(entry.at)}</Field>
          <Field term="Разбор">{entry.parseResultLabel}</Field>
          {entry.resolution !== null && (
            <Field term="Разобрано">
              {entry.resolution.by.name}, {formatPreciseDateTime(entry.resolution.at)}. «
              {entry.resolution.comment}»
            </Field>
          )}
          <Field term="Исходный вид">
            <Raw>{entry.body}</Raw>
          </Field>
        </Fields>
      );
    case 'action':
      return (
        <Fields>
          <Field term="Автор">{actorName(entry.actor)}</Field>
          <Field term="Время">{formatPreciseDateTime(entry.at)}</Field>
          <Field term="Что сделано">{formatTextParts(entry.text)}</Field>
          {entry.reason !== null && <Field term="Причина">«{entry.reason}»</Field>}
          {entry.reconciliationRun !== null && (
            <Field term="Запуск сверки">
              <RunRef run={entry.reconciliationRun} />
            </Field>
          )}
        </Fields>
      );
  }
}

/** Автор записи; `null` — Система. */
function actorName(actor: Person | null): string {
  return actor?.name ?? SYSTEM;
}

function Fields({ children }: { children: ReactNode }) {
  return (
    <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_minmax(0,1fr)]">
      {children}
    </dl>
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

/** Текст как пришёл от исполнителя. */
function Raw({ children }: { children: string }) {
  return (
    <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap">
      {children}
    </pre>
  );
}
