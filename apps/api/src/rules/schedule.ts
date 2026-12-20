import { addSeconds, decide, type Decision, type RuleContext } from './decision.js';
import { applyInfo } from './info.js';
import type { AttemptTrigger, ExecutorInfo, RuleThresholds, TaskRules, Verdict } from './model.js';
import { techStateOf } from './status.js';

/** Что сделать, когда наступит срок следующего действия. */
export type DueAction = 'attempt' | 'status_query' | null;

/**
 * Следующее действие вытекает из технического состояния (ADR-0020): «ждёт попытки» — попытка;
 * «ждёт результата» и «снято с контроля» без окончательного ответа — запрос состояния;
 * остальное — ничего.
 */
export function dueAction(task: TaskRules): DueAction {
  switch (techStateOf(task)) {
    case 'awaiting_attempt':
      return 'attempt';
    case 'awaiting_result':
    case 'closed_with_receipt':
      return 'status_query';
    case 'closed_without_receipt':
      return task.notFoundFinalAt === null ? 'status_query' : null;
    default:
      return null;
  }
}

function nextRetryPause(task: TaskRules, thresholds: RuleThresholds): number {
  return task.retryPauseSeconds === null
    ? thresholds.retryPauseMinSeconds
    : Math.min(task.retryPauseSeconds * 2, thresholds.retryPauseMaxSeconds);
}

function nextQueryInterval(task: TaskRules, thresholds: RuleThresholds): number {
  return task.statusQueryIntervalSeconds === null
    ? thresholds.firstStatusQueryAfterSeconds
    : Math.min(task.statusQueryIntervalSeconds * 2, thresholds.statusQueryIntervalMaxSeconds);
}

/**
 * Срок следующего действия наступил, а действия по техническому состоянию нет: срок снимается,
 * чтобы фоновый процесс не выбирал задание снова. Версию карточки не меняет. Если действие
 * положено, бросает исключение.
 */
export function dropNextAction(task: TaskRules, ctx: RuleContext): Decision {
  if (dueAction(task) !== null) {
    throw new Error(`Срок не снимается: положено действие «${dueAction(task)}»`);
  }
  return decide(task, { ...task, nextActionAt: null }, ctx.now);
}

// ---------------------------------------------------------------- попытка

export interface AttemptStart extends Decision {
  /** Кто запустил попытку: Система, ручной повтор или возобновление. */
  trigger: AttemptTrigger;
  /** Срок действия попытки (ADR-0018): записывается до отправки и уходит исполнителю. */
  expiresAt: Date;
}

/**
 * Шаг 1 попытки — захват. Срок действия попытки записывается до отправки, отметка о запросе
 * ручной попытки снимается. Версию карточки захват не меняет. Аренду ведёт модуль.
 */
export function startAttempt(task: TaskRules, ctx: RuleContext): AttemptStart {
  if (dueAction(task) !== 'attempt') {
    throw new Error(`Попытка не положена: техническое состояние «${techStateOf(task)}»`);
  }
  const expiresAt = addSeconds(ctx.now, ctx.thresholds.attemptTtlSeconds);
  const next: TaskRules = { ...task, lastAttemptExpiresAt: expiresAt, pendingManualAttempt: null };
  return {
    trigger: task.pendingManualAttempt ?? 'system',
    expiresAt,
    ...decide(task, next, ctx.now),
  };
}

/** Исход попытки, как его разобрал клиент исполнителя. */
export type AttemptOutcome =
  /** `200 receipt`: текущее состояние операции — квитанция, результат или отказ. */
  | { kind: 'receipt'; info: ExecutorInfo }
  /** `200 rejected`: отказ по содержанию. */
  | { kind: 'rejected'; info: Extract<ExecutorInfo, { kind: 'rejection' }> }
  /** `400 format_error`. */
  | { kind: 'format_error' }
  /** `200 attempt_expired`: временный сбой, следующая попытка получит новый срок. */
  | { kind: 'attempt_expired' }
  /** Сеть, таймаут, `5xx`, прочие `4xx`. */
  | { kind: 'temporary_failure' }
  /** `2xx`, который не удалось разобрать: дальше как при временном сбое. */
  | { kind: 'unparsed' };

export interface AttemptEvent {
  outcome: AttemptOutcome;
  /** Сведения, уже полученные по заданию: нужны, если в исходе есть сведения. */
  received: readonly ExecutorInfo[];
}

export interface AttemptDecision extends Decision {
  /** Вердикт для сведений из ответа; null — сведений в ответе нет. */
  verdict: Verdict | null;
}

/**
 * Шаг 3 попытки — запись исхода по задании, перечитанному под блокировкой.
 * - Сведения применяются по общим правилам.
 * - Ошибка формата останавливает автоповторы до ручного повтора.
 * - Временный сбой планирует автоповтор через удвоенную паузу.
 * - Если оператор запросил «Повторить сейчас» после захвата, после сбоя или ошибки формата
 *   следующая попытка — на «сейчас».
 * Если задание уже не ждёт попытки (закрыто, пришли сведения), новая попытка не планируется.
 */
export function applyAttemptOutcome(
  task: TaskRules,
  event: AttemptEvent,
  ctx: RuleContext,
): AttemptDecision {
  const { outcome } = event;
  const { now, thresholds } = ctx;

  if (outcome.kind === 'receipt' || outcome.kind === 'rejected') {
    return applyInfo(
      task,
      { info: outcome.info, source: 'attempt', received: event.received },
      ctx,
    );
  }
  if (techStateOf(task) !== 'awaiting_attempt') {
    return { verdict: null, ...decide(task, task, now) };
  }
  if (outcome.kind === 'format_error') {
    // Исполнитель ответил: серия сбоев прервалась. Ручной повтор, запрошенный после захвата,
    // уходит сразу и сам решает, останавливаться ли.
    const manual = task.pendingManualAttempt !== null;
    const next: TaskRules = {
      ...task,
      formatStopped: !manual,
      nextActionAt: manual ? now : null,
      retryPauseSeconds: null,
      failingSince: null,
    };
    return { verdict: null, ...decide(task, next, now) };
  }

  const failingSince = task.failingSince ?? now;
  let next: TaskRules;
  if (task.pendingManualAttempt !== null) {
    next = { ...task, failingSince, nextActionAt: now };
  } else {
    const pause = nextRetryPause(task, thresholds);
    next = {
      ...task,
      failingSince,
      retryPauseSeconds: pause,
      nextActionAt: addSeconds(now, pause),
    };
  }
  return { verdict: null, ...decide(task, next, now) };
}

// ---------------------------------------------------------------- запрос состояния

/** Исход запроса состояния, как его разобрал клиент исполнителя. */
export type StatusQueryOutcome =
  | { kind: 'info_received'; info: ExecutorInfo }
  /** `404 operation_not_found`. */
  | { kind: 'not_found' }
  | { kind: 'temporary_failure' }
  | { kind: 'unparsed' };

/** Исход для записи запроса: «такой операции нет» бывает окончательным. */
export type StatusQueryRecordedOutcome = StatusQueryOutcome['kind'] | 'not_found_final';

export interface StatusQueryEvent {
  outcome: StatusQueryOutcome;
  received: readonly ExecutorInfo[];
  /** Автоматический запрос двигает расписание, запрос оператора — нет. */
  initiatedBy: 'system' | 'operator';
}

export interface StatusQueryDecision extends Decision {
  verdict: Verdict | null;
  recordedOutcome: StatusQueryRecordedOutcome;
}

/**
 * Ответ «такой операции нет» окончательный только для закрытого задания без квитанции и только
 * если получен позже срока последней попытки плюс запас; если попыток не было — сразу (ADR-0018).
 */
export function isFinalNotFound(task: TaskRules, ctx: RuleContext): boolean {
  if (techStateOf(task) !== 'closed_without_receipt') return false;
  if (task.lastAttemptExpiresAt === null) return true;
  const deadline = addSeconds(task.lastAttemptExpiresAt, ctx.thresholds.attemptTtlMarginSeconds);
  return ctx.now.getTime() > deadline.getTime();
}

/**
 * Шаг 3 запроса состояния. Сведения применяются по общим правилам. Окончательное «такой операции
 * нет» прекращает запросы. Если нового нет, автоматический запрос удваивает интервал до потолка.
 */
export function applyStatusQueryOutcome(
  task: TaskRules,
  event: StatusQueryEvent,
  ctx: RuleContext,
): StatusQueryDecision {
  const { outcome } = event;
  const { now, thresholds } = ctx;

  const backOff = (current: TaskRules): TaskRules => {
    if (event.initiatedBy !== 'system' || dueAction(current) !== 'status_query') return current;
    const interval = nextQueryInterval(current, thresholds);
    return {
      ...current,
      statusQueryIntervalSeconds: interval,
      nextActionAt: addSeconds(now, interval),
    };
  };

  if (outcome.kind === 'info_received') {
    const applied = applyInfo(
      task,
      { info: outcome.info, source: 'status_query', received: event.received },
      ctx,
    );
    if (applied.verdict === 'applied') return { ...applied, recordedOutcome: outcome.kind };
    const next = backOff(applied.task);
    return {
      ...decide(task, next, now, { queueRecords: applied.queueRecords }),
      verdict: applied.verdict,
      recordedOutcome: outcome.kind,
    };
  }

  if (outcome.kind === 'not_found' && isFinalNotFound(task, ctx)) {
    const next: TaskRules = {
      ...task,
      notFoundFinalAt: now,
      nextActionAt: null,
      statusQueryIntervalSeconds: null,
    };
    return { verdict: null, recordedOutcome: 'not_found_final', ...decide(task, next, now) };
  }

  return { verdict: null, recordedOutcome: outcome.kind, ...decide(task, backOff(task), now) };
}
