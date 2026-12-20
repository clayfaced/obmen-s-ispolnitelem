import type { QueueRecordKind, RuleThresholds, TaskRules, TextPart } from './model.js';
import { techStateOf } from './status.js';

/** Текущее время и пороги: ядро не обращается к часам и настройкам само. */
export interface RuleContext {
  now: Date;
  thresholds: RuleThresholds;
}

/** Новая запись очереди, которую модуль вставляет вместе с решением. */
export interface NewQueueRecord {
  kind: Extract<QueueRecordKind, 'contradiction' | 'after_close'>;
  /**
   * Суть одной строкой, с риска: «Возможна двойная выплата · документ 104113». Её показывает
   * строка очереди и первая строка записи в карточке; полное описание — в подсказке.
   */
  summary: string;
  description: string;
}

/** Событие хронологии инициатора: модуль пишет его в журнал действий видом, видимым инициатору. */
export interface InitiatorEvent {
  kind: 'receipt' | 'result' | 'rejection' | 'closed' | 'resumed';
  /** Строка хронологии для инициатора: моменты времени — частями, как в тексте статуса. */
  text: TextPart[];
  /** Суть той же строкой без моментов времени — для журнала действий. */
  summary: string;
  /** Причина для журнала действий: у закрытия — причина оператора. */
  reason?: string;
}

/** Событие, в тексте которого нет моментов времени. */
export function plainEvent(kind: InitiatorEvent['kind'], text: string): InitiatorEvent {
  return { kind, text: [text], summary: text };
}

/** Решение ядра: что записать в строку задания и рядом с ней. */
export interface Decision {
  /** Все поля правил задания после события. */
  task: TaskRules;
  /** Только изменившиеся поля — для `UPDATE`. Пустой объект — строку менять не нужно. */
  patch: Partial<TaskRules>;
  /**
   * Менять ли версию карточки и время последнего изменения. Меняются только вместе с
   * техническим состоянием, сведениями, отметкой о закрытии и записями очереди (ADR-0016).
   */
  versionChanged: boolean;
  queueRecords: NewQueueRecord[];
  initiatorEvents: InitiatorEvent[];
}

/** Поля последних применённых сведений: их изменение меняет версию карточки. */
const INFO_FIELDS = [
  'infoKind',
  'infoSeq',
  'paymentDocument',
  'executedAt',
  'rejectionCode',
  'rejectionText',
] as const satisfies ReadonlyArray<keyof TaskRules>;

export function addSeconds(date: Date, seconds: number): Date {
  return new Date(date.getTime() + seconds * 1000);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

/**
 * Начало технического состояния, в которое задание перешло (ADR-0016): для «ждёт попытки» —
 * начало доставки (создание или возобновление), для остальных — момент перехода.
 */
function techStateStart(after: TaskRules, now: Date): Date {
  return techStateOf(after) === 'awaiting_attempt' ? after.deliveryStartedAt : now;
}

/**
 * Собирает решение из состояния до и после события. Если сменилось техническое состояние,
 * момент его начала пересчитывается.
 */
export function decide(
  before: TaskRules,
  after: TaskRules,
  now: Date,
  extras: {
    queueRecords?: NewQueueRecord[];
    initiatorEvents?: InitiatorEvent[];
    /** Записи очереди изменились помимо `queueRecords`: разобраны или поставлены модулем. */
    queueRecordsChanged?: boolean;
  } = {},
): Decision {
  const techChanged = techStateOf(before) !== techStateOf(after);
  const task: TaskRules = techChanged
    ? { ...after, techStateSince: techStateStart(after, now) }
    : after;

  const patch: Partial<TaskRules> = {};
  for (const key of Object.keys(task) as Array<keyof TaskRules>) {
    if (!sameValue(before[key], task[key])) {
      (patch as Record<string, unknown>)[key] = task[key];
    }
  }

  const queueRecords = extras.queueRecords ?? [];
  const versionChanged =
    techChanged ||
    INFO_FIELDS.some((key) => !sameValue(before[key], task[key])) ||
    before.closed !== task.closed ||
    queueRecords.length > 0 ||
    (extras.queueRecordsChanged ?? false);

  return {
    task,
    patch,
    versionChanged,
    queueRecords,
    initiatorEvents: extras.initiatorEvents ?? [],
  };
}
