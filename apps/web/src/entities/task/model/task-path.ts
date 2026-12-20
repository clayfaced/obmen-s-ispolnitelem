import {
  type InitiatorTaskCard,
  type JournalEntry,
  type OperatorTaskCard,
  TASK_STATUS_LABELS,
  type TaskStatus,
  type TimelineKind,
} from '@obmen/contracts';

/**
 * Состояние станции пути задания:
 * - `passed` — событие пришло: станция закрашена;
 * - `current` — задание сейчас здесь: белая с рамкой и ореолом;
 * - `ahead` — ещё не было: белая с бледной рамкой, линия к ней бледная;
 * - `skipped` — события не было, но задание дошло дальше (отказ или закрытие без квитанции):
 *   станция пустая, а линия идёт через неё к исходу.
 */
export type StationState = 'passed' | 'current' | 'ahead' | 'skipped';

/** Окончательный статус — исход на последней станции: её закрашивают цветом статуса. */
export type OutcomeStatus = Extract<TaskStatus, 'done' | 'rejected' | 'closed'>;

export interface PathStation {
  /** Постоянный ключ: станция та же, когда опрос меняет подпись («Передаётся» → «Принято…»). */
  id: 'created' | 'delivery' | 'outcome';
  label: string;
  state: StationState;
  tone: OutcomeStatus | null;
  /** Когда событие пришло; у станций без события и без известного времени — `null`. */
  at: string | null;
}

/**
 * Событие, которое дало исход каждого окончательного статуса, — вид записи хронологии
 * инициатора. Результат и отказ — те же виды у сведений исполнителя в журнале оператора.
 */
const OUTCOME_EVENT = {
  done: 'result',
  rejected: 'rejection',
  closed: 'closed',
} as const satisfies Record<OutcomeStatus, TimelineKind>;

function isOutcome(status: TaskStatus): status is OutcomeStatus {
  return Object.hasOwn(OUTCOME_EVENT, status);
}

/** Что известно о задании по фактам: статус и моменты событий, которые уже пришли. */
interface PathFacts {
  status: TaskStatus;
  createdAt: string;
  /** Квитанция исполнителя; `null` — её не было. */
  receiptAt: string | null;
  /** Момент события, давшего нынешний исход («Выполнено», «Отклонено», закрытие). */
  outcomeAt: string | null;
}

/**
 * Путь задания одной линией: «Создано» → «Принято исполнителем» (пока доставляется —
 * «Передаётся») → исход. Станции — только по фактам: станция закрашена, когда событие пришло,
 * а не когда его ждут. Путь — дорога к исходу: квитанция, пришедшая позже исхода (задание уже
 * закрыли или исполнитель уже отказал), станцию приёма не закрашивает — она видна в хронологии.
 */
function taskPath({ status, createdAt, receiptAt, outcomeAt }: PathFacts): PathStation[] {
  const tone = isOutcome(status) ? status : null;
  const receipt =
    receiptAt !== null && (outcomeAt === null || Date.parse(receiptAt) <= Date.parse(outcomeAt))
      ? receiptAt
      : null;
  // Результат исполнителя — тоже факт приёма: исполнил — значит, принял. Отказ и закрытие — нет.
  const accepted = receipt !== null || status === 'done';
  const delivery: StationState =
    status === 'sending' ? 'current' : accepted ? 'passed' : tone !== null ? 'skipped' : 'ahead';
  return [
    { id: 'created', label: 'Создано', state: 'passed', tone: null, at: createdAt },
    {
      id: 'delivery',
      label: status === 'sending' ? 'Передаётся' : 'Принято исполнителем',
      state: delivery,
      tone: null,
      at: delivery === 'passed' ? receipt : null,
    },
    {
      id: 'outcome',
      label: tone === null ? 'Исход' : TASK_STATUS_LABELS[tone],
      state: tone !== null ? 'passed' : status === 'accepted' ? 'current' : 'ahead',
      tone,
      at: tone === null ? null : outcomeAt,
    },
  ];
}

function latestAt(entries: ReadonlyArray<{ at: string }>): string | null {
  return entries.reduce<string | null>((max, e) => (max === null || e.at > max ? e.at : max), null);
}

/** Путь в блоке статуса карточки инициатора: моменты — из хронологии задания. */
export function initiatorTaskStations(
  card: Pick<InitiatorTaskCard, 'status' | 'createdAt' | 'timeline'>,
): PathStation[] {
  const at = (kind: TimelineKind) =>
    latestAt(card.timeline.filter((entry) => entry.kind === kind));
  return taskPath({
    status: card.status,
    createdAt: card.createdAt,
    receiptAt: at('receipt'),
    outcomeAt: isOutcome(card.status) ? at(OUTCOME_EVENT[card.status]) : null,
  });
}

type InfoEntry = Extract<JournalEntry, { type: 'info' }>;

/** Запись журнала обмена — столько, сколько нужно пути: у сведений ещё вид и вердикт. */
type JournalFact =
  | Pick<InfoEntry, 'type' | 'at' | 'kind' | 'verdict'>
  | Pick<Exclude<JournalEntry, { type: 'info' }>, 'type' | 'at'>;

/** Путь в шапке карточки оператора: квитанция и закрытие — из карточки, исход — из журнала. */
export function operatorTaskStations(
  card: Pick<OperatorTaskCard, 'status' | 'createdAt' | 'receiptAt'> & {
    closure: Pick<NonNullable<OperatorTaskCard['closure']>, 'closedAt'> | null;
    journal: readonly JournalFact[];
  },
): PathStation[] {
  const applied = (kind: InfoEntry['kind']) =>
    latestAt(
      card.journal.filter((e) => e.type === 'info' && e.kind === kind && e.verdict === 'applied'),
    );
  const { status } = card;
  const outcomeAt = !isOutcome(status)
    ? null
    : status === 'closed'
      ? (card.closure?.closedAt ?? null)
      : applied(OUTCOME_EVENT[status]);
  return taskPath({ status, createdAt: card.createdAt, receiptAt: card.receiptAt, outcomeAt });
}
