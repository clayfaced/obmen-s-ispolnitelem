import {
  type InitiatorTaskCard,
  type OperatorTaskCard,
  TASK_STATUS_LABELS,
  type TaskStatus,
} from '@obmen/contracts';

/**
 * Состояние станции пути задания (DESIGN.md, «Путь задания»):
 * - `passed` — событие пришло: станция закрашена;
 * - `current` — задание сейчас здесь: белая с рамкой и ореолом;
 * - `ahead` — ещё не было: белая с бледной рамкой, линия к ней бледная;
 * - `skipped` — события не было, но задание дошло дальше (отказ или закрытие без квитанции):
 *   станция пустая, а линия идёт через неё к исходу.
 */
export type StationState = 'passed' | 'current' | 'ahead' | 'skipped';

/** Исход на последней станции: её закрашивают цветом статуса. */
export type StationTone = 'done' | 'rejected' | 'closed';

export interface PathStation {
  /** Постоянный ключ: станция та же, когда опрос меняет подпись («Передаётся» → «Принято…»). */
  id: 'created' | 'delivery' | 'outcome';
  label: string;
  state: StationState;
  tone: StationTone | null;
  /** Когда событие пришло; у станций без события и без известного времени — `null`. */
  at: string | null;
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

const OUTCOMES: Partial<Record<TaskStatus, StationTone>> = {
  done: 'done',
  rejected: 'rejected',
  closed: 'closed',
};

/**
 * Путь задания одной линией: «Создано» → «Принято исполнителем» (пока доставляется —
 * «Передаётся») → исход. Станции — только по фактам (The One Line Rule): станция закрашена,
 * когда событие пришло, а не когда его ждут.
 */
function taskPath({ status, createdAt, receiptAt, outcomeAt }: PathFacts): PathStation[] {
  const tone = OUTCOMES[status] ?? null;
  // Результат исполнителя — тоже факт приёма: исполнил — значит, принял. Отказ и закрытие — нет.
  const accepted = receiptAt !== null || status === 'done';
  const delivery: StationState =
    status === 'sending' ? 'current' : accepted ? 'passed' : tone !== null ? 'skipped' : 'ahead';
  return [
    { id: 'created', label: 'Создано', state: 'passed', tone: null, at: createdAt },
    {
      id: 'delivery',
      label: status === 'sending' ? 'Передаётся' : 'Принято исполнителем',
      state: delivery,
      tone: null,
      at: delivery === 'passed' ? receiptAt : null,
    },
    {
      id: 'outcome',
      label: tone === null ? 'Исход' : TASK_STATUS_LABELS[status],
      state: tone !== null ? 'passed' : status === 'accepted' ? 'current' : 'ahead',
      tone,
      at: tone === null ? null : outcomeAt,
    },
  ];
}

/** Вид хронологии инициатора, который дал исход каждого окончательного статуса. */
const OUTCOME_KIND = { done: 'result', rejected: 'rejection', closed: 'closed' } as const;

function latestAt(entries: ReadonlyArray<{ at: string }>): string | null {
  return entries.reduce<string | null>((max, e) => (max === null || e.at > max ? e.at : max), null);
}

/** Путь в блоке статуса карточки инициатора: моменты — из хронологии задания. */
export function initiatorTaskStations(
  card: Pick<InitiatorTaskCard, 'status' | 'createdAt' | 'timeline'>,
): PathStation[] {
  const at = (kind: string) => latestAt(card.timeline.filter((entry) => entry.kind === kind));
  const outcomeKind = OUTCOME_KIND[card.status as keyof typeof OUTCOME_KIND] as string | undefined;
  return taskPath({
    status: card.status,
    createdAt: card.createdAt,
    receiptAt: at('receipt'),
    outcomeAt: outcomeKind === undefined ? null : at(outcomeKind),
  });
}

/** Запись журнала обмена, по которой видно применённые сведения исполнителя. */
interface JournalFact {
  type: string;
  at: string;
  kind?: string;
  verdict?: string;
}

/** Путь в шапке карточки оператора: квитанция и закрытие — из карточки, исход — из журнала. */
export function operatorTaskStations(
  card: Pick<OperatorTaskCard, 'status' | 'createdAt' | 'receiptAt'> & {
    closure: { closedAt: string } | null;
    journal: readonly JournalFact[];
  },
): PathStation[] {
  const applied = (kind: string) =>
    latestAt(
      card.journal.filter((e) => e.type === 'info' && e.kind === kind && e.verdict === 'applied'),
    );
  const outcomeAt =
    card.status === 'closed'
      ? (card.closure?.closedAt ?? null)
      : card.status === 'done'
        ? applied('result')
        : card.status === 'rejected'
          ? applied('rejection')
          : null;
  return taskPath({
    status: card.status,
    createdAt: card.createdAt,
    receiptAt: card.receiptAt,
    outcomeAt,
  });
}
