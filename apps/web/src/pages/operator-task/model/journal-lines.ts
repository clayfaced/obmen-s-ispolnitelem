import type { JournalEntry, OpenQueueRecord } from '@obmen/contracts';

/** Вид записи журнала обмена: фильтр журнала. */
export type JournalKind = JournalEntry['type'];

type AttemptEntry = Extract<JournalEntry, { type: 'attempt' }>;
type QueryEntry = Extract<JournalEntry, { type: 'status_query' }>;
type InfoEntry = Extract<JournalEntry, { type: 'info' }>;

/** Строка журнала: одна запись или серия однообразных записей подряд. */
export type JournalLine =
  | { kind: 'entry'; key: string; entry: JournalEntry }
  | {
      kind: 'series';
      key: string;
      /** Подпись по содержанию: «Попытки № 1–16: временный сбой». */
      label: string;
      /** Серия без новостей: повторы сведений и запросы с прежним ответом. */
      quiet: boolean;
      /** Записи серии, новые первыми. */
      entries: JournalEntry[];
    };

/** Серия — от трёх записей подряд: две строки свёртка не сокращает. */
const MIN_SERIES = 3;

/** Исходы автоповтора, которые повторяются сериями, пока исполнитель недоступен. */
const REPEATED_ATTEMPT_OUTCOMES: ReadonlySet<AttemptEntry['outcome']> = new Set([
  'temporary_failure',
  'unknown',
  'unparsed',
  'attempt_expired',
]);

const REPEATED_VERDICTS: ReadonlySet<InfoEntry['verdict']> = new Set(['duplicate', 'stale']);

/** Ключ записи журнала: вид и идентификатор. */
export function journalEntryKey(entry: JournalEntry): string {
  return `${entry.type}-${entry.id}`;
}

/** К какой серии относится запись; `counted` — запись входит в число серии. */
interface SeriesSlot {
  key: string;
  quiet: boolean;
  counted: boolean;
}

/**
 * Серия записи. Попытки Системы с одним исходом сбоя — серия сбоев. Запросы состояния Системы
 * с прежним ответом (сведения — повтор или устарели, «такой операции нет») — без новостей, вместе
 * со сведениями этих ответов. Повторы сведений из сообщений — без новостей. Остальное — по одной.
 */
function slotOf(entry: JournalEntry, sameAnswers: ReadonlySet<string>): SeriesSlot | null {
  switch (entry.type) {
    case 'attempt':
      return entry.trigger === 'system' && REPEATED_ATTEMPT_OUTCOMES.has(entry.outcome)
        ? { key: `attempt:${entry.outcome}`, quiet: false, counted: true }
        : null;
    case 'status_query':
      if (entry.initiatedBy !== 'system') return null;
      if (entry.outcome === 'info_received') {
        return sameAnswers.has(entry.id) ? { key: 'query:same', quiet: true, counted: true } : null;
      }
      return {
        key: `query:${entry.outcome}`,
        quiet: entry.outcome === 'not_found',
        counted: true,
      };
    case 'info':
      if (!REPEATED_VERDICTS.has(entry.verdict)) return null;
      if (entry.statusQueryId !== null && sameAnswers.has(entry.statusQueryId)) {
        return { key: 'query:same', quiet: true, counted: false };
      }
      return { key: `info:${entry.kind}`, quiet: true, counted: true };
    case 'message':
    case 'action':
      return null;
  }
}

/** Запросы состояния, на которые исполнитель ответил тем, что уже было известно. */
function queriesWithSameAnswer(entries: readonly JournalEntry[]): Set<string> {
  const verdicts = new Map<string, boolean>();
  for (const entry of entries) {
    if (entry.type !== 'info' || entry.statusQueryId === null) continue;
    const same = verdicts.get(entry.statusQueryId) ?? true;
    verdicts.set(entry.statusQueryId, same && REPEATED_VERDICTS.has(entry.verdict));
  }
  return new Set([...verdicts].filter(([, same]) => same).map(([id]) => id));
}

/** Подпись серии по содержанию: что повторялось и сколько раз. */
function seriesLabel(slotKey: string, entries: readonly JournalEntry[]): string {
  const attempts = entries.filter((entry): entry is AttemptEntry => entry.type === 'attempt');
  const queries = entries.filter((entry): entry is QueryEntry => entry.type === 'status_query');
  const infos = entries.filter((entry): entry is InfoEntry => entry.type === 'info');
  if (attempts[0] !== undefined) {
    const numbers = attempts.map((entry) => entry.attemptNumber);
    return `Попытки № ${Math.min(...numbers)}–${Math.max(...numbers)}: ${attempts[0].outcomeLabel}`;
  }
  if (queries[0] !== undefined) {
    const answer = slotKey === 'query:same' ? 'прежний ответ' : queries[0].outcomeLabel;
    return `Запросы состояния × ${queries.length}: ${answer}`;
  }
  return `Повторы сведений × ${infos.length}: ${infos[0]?.kindLabel ?? ''}`;
}

/**
 * Строки журнала, новые первыми (F20, F21): подряд идущие однообразные записи свёрнуты в серию
 * с подписью по содержанию. `entries` — хронология API, старые первыми.
 */
export function journalLines(entries: readonly JournalEntry[]): JournalLine[] {
  const sameAnswers = queriesWithSameAnswer(entries);
  const lines: JournalLine[] = [];
  let run: { slot: SeriesSlot; entries: JournalEntry[]; counted: number } | null = null;

  const flush = () => {
    if (run === null) return;
    // Ключ серии — по самой старой записи: новые записи приходят сверху, и ключ по ним менялся бы
    // при каждом опросе, а раскрытая серия сворачивалась бы под рукой оператора.
    const oldest = run.entries.at(-1);
    if (run.counted >= MIN_SERIES && oldest !== undefined) {
      lines.push({
        kind: 'series',
        key: `series-${journalEntryKey(oldest)}`,
        label: seriesLabel(run.slot.key, run.entries),
        quiet: run.slot.quiet,
        entries: run.entries,
      });
    } else {
      for (const entry of run.entries) lines.push(entryLine(entry));
    }
    run = null;
  };

  for (const entry of [...entries].reverse()) {
    const slot = slotOf(entry, sameAnswers);
    if (slot === null) {
      flush();
      lines.push(entryLine(entry));
      continue;
    }
    if (run?.slot.key !== slot.key) {
      flush();
      run = { slot, entries: [], counted: 0 };
    }
    run.entries.push(entry);
    if (slot.counted) run.counted += 1;
  }
  flush();
  return lines;
}

/** Записи одного вида, новые первыми и без свёртки (F22). */
export function journalLinesOfKind(
  entries: readonly JournalEntry[],
  kind: JournalKind,
): JournalLine[] {
  return [...entries]
    .reverse()
    .filter((entry) => entry.type === kind)
    .map(entryLine);
}

function entryLine(entry: JournalEntry): JournalLine {
  return { kind: 'entry', key: journalEntryKey(entry), entry };
}

/**
 * Записи журнала, из-за которых появилась запись очереди (F24): сведения, пришедшие в тот же
 * момент, — противоречие или применённые после закрытия. Если момент не совпал, у противоречия —
 * все сведения с вердиктом «противоречие».
 */
export function entriesOfRecord(
  record: OpenQueueRecord,
  entries: readonly JournalEntry[],
): string[] {
  const infos = entries.filter((entry): entry is InfoEntry => entry.type === 'info');
  const verdict = record.kind === 'contradiction' ? 'contradiction' : 'applied';
  const sameMoment = infos.filter(
    (entry) => entry.verdict === verdict && Date.parse(entry.at) === Date.parse(record.createdAt),
  );
  const found =
    sameMoment.length > 0 || record.kind !== 'contradiction'
      ? sameMoment
      : infos.filter((entry) => entry.verdict === 'contradiction');
  return found.map(journalEntryKey);
}
