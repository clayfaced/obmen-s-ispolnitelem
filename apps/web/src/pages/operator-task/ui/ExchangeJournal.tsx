import type { JournalEntry, UnparsedResponse } from '@obmen/contracts';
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
import {
  createContext,
  type KeyboardEvent,
  type ReactNode,
  use,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  actorName,
  formatEventTime,
  formatPreciseDateTime,
  formatTextParts,
} from '@/shared/lib/format';
import { Link } from 'react-router';
import { unparsedMessagePath } from '@/shared/config/routes';
import { Badge } from '@/shared/ui/badge';
import { CopyableKey } from '@/shared/ui/copyable-key';
import { Detail, DetailList } from '@/shared/ui/details';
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

/**
 * Строки журнала с клавиатуры — как строки таблиц оператора: у списка одна остановка Tab
 * (строка, на которой был фокус, иначе первая), ↑/↓ и j/k, Home/End выбирают строку,
 * Enter раскрывает её. Без этого журнал на 120 записей — 120 остановок Tab.
 */
const JournalRowsContext = createContext<{
  tabbableKey: string | null;
  select: (key: string) => void;
}>({
  tabbableKey: null,
  select: () => undefined,
});

const JOURNAL_ROW = '[data-journal-row]';

function moveBetweenRows(event: KeyboardEvent<HTMLOListElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  const { target } = event;
  if (!(target instanceof HTMLElement) || !target.matches(JOURNAL_ROW)) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(JOURNAL_ROW)];
  const index = rows.indexOf(target);
  const focusAt = (next: number) => {
    event.preventDefault();
    rows[Math.max(0, Math.min(next, rows.length - 1))]?.focus();
  };
  switch (event.key) {
    case 'ArrowDown':
    case 'j':
      focusAt(index + 1);
      return;
    case 'ArrowUp':
    case 'k':
      focusAt(index - 1);
      return;
    case 'Home':
      focusAt(0);
      return;
    case 'End':
      focusAt(rows.length - 1);
      return;
  }
}

const FILTERS: ReadonlyArray<{ value: Filter; label: string }> = [
  { value: 'all', label: 'Всё' },
  { value: 'attempt', label: 'Попытки' },
  { value: 'status_query', label: 'Запросы состояния' },
  { value: 'info', label: 'Сведения' },
  { value: 'message', label: 'Сообщения' },
  // Не «Действия»: так называется колонка кнопок справа (F43). Записи этого вида — значимые
  // изменения задания из журнала действий: людей и Системы.
  { value: 'action', label: 'Изменения' },
];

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
  const [selectedRow, setSelectedRow] = useState<string | null>(null);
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
  const tabbableKey = selectedRow ?? lines[0]?.key ?? null;
  const rowsContext = useMemo(() => ({ tabbableKey, select: setSelectedRow }), [tabbableKey]);
  // Выбранной строки больше нет на экране (сменили вид, запись ушла в серию при опросе) —
  // остановка Tab снова у первой строки.
  useLayoutEffect(() => {
    if (selectedRow === null) return;
    if (listRef.current?.querySelector(`${JOURNAL_ROW}[tabindex="0"]`) == null)
      setSelectedRow(null);
  }, [selectedRow, lines]);

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id={headingId} className="type-section-title font-semibold">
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
              // Кнопки фильтра — белые на поле, как поля; выбранный вид — тонированным синим.
              className={cn(
                'bg-card aria-pressed:border-transparent aria-pressed:bg-secondary aria-pressed:text-secondary-foreground',
                counts[item.value] === 0 && 'text-muted-foreground',
              )}
            >
              {item.label}
              {/* Число — обычным начертанием, без прозрачности: на выбранном (тонированном) виде
                  прозрачность давала 4,3:1 (axe). */}
              <span className="font-normal tabular-nums">{counts[item.value]}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {lines.length === 0 ? (
        <p className="rounded-lg border bg-card px-3 py-6 text-center text-muted-foreground">
          Записей этого вида нет
        </p>
      ) : (
        <JournalRowsContext value={rowsContext}>
          <ol
            ref={listRef}
            aria-labelledby={headingId}
            onKeyDown={moveBetweenRows}
            className="rounded-lg border bg-card"
          >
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
        </JournalRowsContext>
      )}
    </section>
  );
}

/** Строка журнала — плотная, как строка таблицы: 13 px, табличные цифры (DESIGN.md). */
const ROW_GRID =
  'type-table grid w-full grid-cols-[1rem_minmax(0,1fr)] items-start gap-x-3 gap-y-0.5 px-3 py-1.5 text-left sm:grid-cols-[1rem_8.5rem_minmax(0,1fr)]';

/** Строка в фокусе с клавиатуры — как строка таблицы: подсветка и полоса чернилами слева. */
const ROW_FOCUS =
  'outline-none focus-visible:bg-muted focus-visible:shadow-[inset_3px_0_0_var(--color-foreground)]';

/**
 * Серия: одна строка с подписью по содержанию; раскрывается в свои записи. У раскрытой серии
 * строка прилипает к верху окна, пока видны её записи: свернуть длинную серию можно и снизу (F39).
 */
function SeriesRow({ line }: { line: Extract<JournalLine, { kind: 'series' }> }) {
  const [open, setOpen] = useState(false);
  const newest = line.entries[0];
  const oldest = line.entries[line.entries.length - 1];
  if (newest === undefined || oldest === undefined) return null;
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  const rows = use(JournalRowsContext);
  return (
    <div>
      <button
        type="button"
        data-journal-row
        tabIndex={rows.tabbableKey === line.key ? 0 : -1}
        onFocus={() => rows.select(line.key)}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={cn(
          ROW_GRID,
          ROW_FOCUS,
          'hover:bg-muted',
          open && 'sticky top-0 z-10 border-b bg-card',
        )}
      >
        <Chevron className="mt-px size-4 text-muted-foreground" aria-hidden />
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
        <ol className="bg-background">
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
  const className = 'mt-px size-4 text-muted-foreground';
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
  const rows = use(JournalRowsContext);
  const key = journalEntryKey(entry);
  return (
    <div
      data-entry={key}
      className={cn(
        highlighted && 'bg-muted shadow-[inset_3px_0_0_var(--color-foreground)]',
        nested && 'pl-4',
      )}
    >
      <button
        type="button"
        data-journal-row
        tabIndex={rows.tabbableKey === key ? 0 : -1}
        onFocus={() => rows.select(key)}
        aria-expanded={open}
        aria-controls={open ? detailsId : undefined}
        onClick={() => setOpen(!open)}
        className={cn(ROW_GRID, ROW_FOCUS, 'hover:bg-muted')}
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

/**
 * Суть итога после вида сведений: у результата — документ («, документ 104113»), у отказа — тире
 * и текст исполнителя в кавычках, как пришёл: это цитата другой стороны.
 */
function outcomeGist(entry: InfoEntry): string {
  if (entry.result !== null) return `, документ ${entry.result.paymentDocument}`;
  if (entry.rejection !== null) return ` — «${entry.rejection.text}»`;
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
        <DetailList compact className="max-sm:grid-cols-1">
          <Detail term="Запуск">{entry.triggerLabel}</Detail>
          <Detail term="Записана">{formatPreciseDateTime(entry.at)}</Detail>
          <Detail term="Срок действия">{formatPreciseDateTime(entry.expiresAt)}</Detail>
          <Detail term="Исход">
            {entry.outcomeLabel}
            {entry.outcomeAt !== null && `, ${formatPreciseDateTime(entry.outcomeAt)}`}
          </Detail>
          {entry.failureDetail !== null && (
            <Detail term="Подробность">{entry.failureDetail}</Detail>
          )}
          <Detail term="Идентификатор попытки">
            <CopyableKey value={entry.id} label="Скопировать идентификатор попытки" />
          </Detail>
          {entry.unparsedResponse !== null && (
            <UnparsedResponseDetails response={entry.unparsedResponse} />
          )}
        </DetailList>
      );
    case 'status_query':
      return (
        <DetailList compact className="max-sm:grid-cols-1">
          <Detail term="Запросил">{actorName(entry.actor)}</Detail>
          <Detail term="Запрос">{formatPreciseDateTime(entry.at)}</Detail>
          <Detail term="Ответ">{formatPreciseDateTime(entry.finishedAt)}</Detail>
          <Detail term="Исход">{entry.outcomeLabel}</Detail>
          {entry.failureDetail !== null && (
            <Detail term="Подробность">{entry.failureDetail}</Detail>
          )}
          {entry.unparsedResponse !== null && (
            <UnparsedResponseDetails response={entry.unparsedResponse} />
          )}
        </DetailList>
      );
    case 'info':
      return (
        <DetailList compact className="max-sm:grid-cols-1">
          <Detail term="Сведения">{entry.kindLabel}</Detail>
          <Detail term="Вердикт">{entry.verdictLabel}</Detail>
          <Detail term="Источник">{entry.sourceLabel}</Detail>
          <Detail term="Номер сообщения">{entry.seq}</Detail>
          {entry.result !== null && (
            <>
              <Detail term="Платёжный документ">{entry.result.paymentDocument}</Detail>
              <Detail term="Время исполнения">
                {formatPreciseDateTime(entry.result.executedAt)}
              </Detail>
            </>
          )}
          {entry.rejection !== null && (
            <Detail term="Отказ">
              {entry.rejection.text} ({entry.rejection.code})
            </Detail>
          )}
          <Detail term="Получено">{formatPreciseDateTime(entry.at)}</Detail>
          {entry.reconciliationRun !== null && (
            <Detail term="Запуск сверки">
              <RunRef run={entry.reconciliationRun} />
            </Detail>
          )}
          <Detail term="Исходный вид">
            <Raw>{JSON.stringify(entry.raw, null, 2)}</Raw>
          </Detail>
        </DetailList>
      );
    case 'message':
      return (
        <DetailList compact className="max-sm:grid-cols-1">
          <Detail term="Получено">{formatPreciseDateTime(entry.at)}</Detail>
          <Detail term="Разбор">{entry.parseResultLabel}</Detail>
          {entry.resolution !== null && (
            <Detail term="Разобрано">
              {entry.resolution.by.name}, {formatPreciseDateTime(entry.resolution.at)}. «
              {entry.resolution.comment}»
            </Detail>
          )}
          <Detail term="Исходный вид">
            <Raw>{entry.body}</Raw>
          </Detail>
          <Detail term="Неразобранные">
            <UnparsedMessageLink id={entry.id}>
              {entry.resolution === null ? 'Открыть и отметить разобранным' : 'Открыть'}
            </UnparsedMessageLink>
          </Detail>
        </DetailList>
      );
    case 'action':
      return (
        <DetailList compact className="max-sm:grid-cols-1">
          <Detail term="Автор">{actorName(entry.actor)}</Detail>
          <Detail term="Время">{formatPreciseDateTime(entry.at)}</Detail>
          <Detail term="Что сделано">{formatTextParts(entry.text)}</Detail>
          {entry.reason !== null && <Detail term="Причина">«{entry.reason}»</Detail>}
          {entry.reconciliationRun !== null && (
            <Detail term="Запуск сверки">
              <RunRef run={entry.reconciliationRun} />
            </Detail>
          )}
        </DetailList>
      );
  }
}

/** Текст как пришёл от исполнителя. */
/** Переход к сообщению на странице «Неразобранные сообщения»: оно там открыто раскрытым. */
function UnparsedMessageLink({ id, children }: { id: string; children: string }) {
  return (
    <Link to={unparsedMessagePath(id)} className="text-primary underline underline-offset-4">
      {children}
    </Link>
  );
}

/** Неразобранный ответ на попытку или запрос состояния: тело как пришло и переход к нему. */
function UnparsedResponseDetails({ response }: { response: UnparsedResponse }) {
  return (
    <>
      <Detail term="Ответ как пришёл">
        <Raw>{response.body}</Raw>
      </Detail>
      <Detail term="Неразобранные">
        <UnparsedMessageLink id={response.messageId}>Открыть</UnparsedMessageLink>
      </Detail>
    </>
  );
}

function Raw({ children }: { children: string }) {
  return (
    <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 font-mono text-xs break-all whitespace-pre-wrap">
      {children}
    </pre>
  );
}
