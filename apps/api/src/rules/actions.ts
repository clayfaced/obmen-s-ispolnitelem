import { addSeconds, decide, type Decision, plainEvent, type RuleContext } from './decision.js';
import {
  OPERATOR_ACTIONS,
  type OperatorActionKind,
  type StateReason,
  type Status,
  type TaskRules,
} from './model.js';
import { STATE_REASON_RULES } from './reasons.js';
import { statusOf } from './status.js';

/** Действие оператора с его данными. Причина уже проверена схемой запроса. */
export type OperatorAction =
  | { kind: 'retry_now' }
  | { kind: 'query_state' }
  | { kind: 'consider_done'; reason: string }
  | { kind: 'resume' }
  | { kind: 'resolve' };

export interface ActionOptions {
  /** Есть ли на задании неразобранная запись очереди. */
  hasOpenQueueRecords: boolean;
}

export type ActionContext = RuleContext & ActionOptions;

export type ActionAvailability =
  | { action: OperatorActionKind; available: true; reason: null }
  | { action: OperatorActionKind; available: false; reason: string };

export type ActionResult = { ok: true; decision: Decision } | { ok: false; reason: string };

/** Таблица ADR-0016 по статусам: null — доступно, иначе текст отказа для оператора. */
const RETRY_NOW_REFUSALS: Record<Status, string | null> = {
  sending: null,
  accepted:
    'Исполнитель уже принял задание: ручной повтор ничего не ускорит и ничего нового не скажет. Чтобы узнать исход, нажмите «Запросить состояние».',
  done: 'Результат уже получен — отправлять нечего.',
  rejected:
    'Отклонённое задание повторно не отправляется: исправить его может только инициатор, создав исправленное задание.',
  closed: 'Задание снято с контроля. Чтобы снова отправлять его, нажмите «Возобновить доставку».',
};

const CONSIDER_DONE_REFUSALS: Record<Status, string | null> = {
  sending: null,
  accepted: null,
  done: 'Задание уже выполнено: результат получен от исполнителя.',
  rejected: 'Исполнитель отказал, дальше решает инициатор. Снимать с контроля нечего.',
  closed: 'Задание уже закрыто без подтверждения.',
};

const RESUME_REFUSAL = 'Возобновить можно только задание в статусе «Закрыто без подтверждения».';

const RESOLVE_REFUSAL =
  'Отмечать нечего. «Долго не доставляется», «Нет результата» и «Ошибка формата» снимаются сами, когда причина исчезает. Разбирать вручную нужно только противоречия, сведения после закрытия и расхождения.';

/**
 * Отказ повторному «Отметить разобранным» — записи очереди или неразобранному сообщению:
 * кто уже отметил. Разбор не перезаписывается.
 */
export function alreadyResolvedRefusal(resolvedBy: string): string {
  return `Уже отмечено разобранным: ${resolvedBy}.`;
}

/** Почему действие недоступно, текстом для оператора; null — доступно. */
function refusal(
  task: TaskRules,
  action: OperatorActionKind,
  options: ActionOptions,
): string | null {
  const status = statusOf(task);
  switch (action) {
    case 'retry_now':
      return RETRY_NOW_REFUSALS[status];
    case 'query_state':
      return null;
    case 'consider_done':
      return CONSIDER_DONE_REFUSALS[status];
    case 'resume':
      return status === 'closed' ? null : RESUME_REFUSAL;
    case 'resolve':
      return options.hasOpenQueueRecords ? null : RESOLVE_REFUSAL;
  }
}

/** Доступно ли действие сейчас, а если нет — почему. */
export function checkOperatorAction(
  task: TaskRules,
  action: OperatorActionKind,
  options: ActionOptions,
): ActionAvailability {
  const reason = refusal(task, action, options);
  return reason === null
    ? { action, available: true, reason: null }
    : { action, available: false, reason };
}

/**
 * Быстрое действие строки очереди у причины из состояния (`STATE_REASON_RULES`) с его
 * доступностью. «Повторить сейчас» и «Запросить состояние» от записей очереди не зависят.
 */
export function quickAction(task: TaskRules, reason: StateReason): ActionAvailability {
  return checkOperatorAction(task, STATE_REASON_RULES[reason].quickAction, {
    hasOpenQueueRecords: false,
  });
}

/** Все пять действий по порядку: для кнопок карточки оператора. */
export function operatorActions(task: TaskRules, options: ActionOptions): ActionAvailability[] {
  return OPERATOR_ACTIONS.map((action) => checkOperatorAction(task, action, options));
}

/**
 * Проверяет и применяет действие оператора. Версию карточки сверяет модуль до вызова.
 * - «Повторить сейчас»: попытка сейчас, пауза сброшена, остановка по ошибке формата снята.
 *   Если попытка уже в пути, следующая уйдёт сразу после её исхода.
 * - «Запросить состояние»: задание не меняется; ответ исполнителя применяет
 *   `applyStatusQueryOutcome` с `initiatedBy: 'operator'`.
 * - «Считать выполненным»: «Закрыто без подтверждения», попыток нет, запросы состояния
 *   продолжаются (ADR-0008).
 * - «Возобновить доставку»: без квитанции — сразу попытка, с квитанцией — сразу запрос состояния;
 *   пороги очереди отсчитываются заново (ADR-0016).
 * - «Отметить разобранным»: поля задания не меняются, версия меняется: записи очереди разбирает
 *   модуль.
 */
export function applyOperatorAction(
  task: TaskRules,
  action: OperatorAction,
  ctx: ActionContext,
): ActionResult {
  const reason = refusal(task, action.kind, ctx);
  if (reason !== null) return { ok: false, reason };

  const { now, thresholds } = ctx;
  switch (action.kind) {
    case 'retry_now': {
      const next: TaskRules = {
        ...task,
        formatStopped: false,
        retryPauseSeconds: null,
        nextActionAt: now,
        pendingManualAttempt: 'retry_now',
      };
      return { ok: true, decision: decide(task, next, now) };
    }
    case 'query_state':
      return { ok: true, decision: decide(task, task, now) };
    case 'consider_done': {
      const firstQuery = thresholds.firstStatusQueryAfterSeconds;
      const next: TaskRules = {
        ...task,
        closed: true,
        everClosed: true,
        closedAt: now,
        closeReason: action.reason,
        formatStopped: false,
        failingSince: null,
        retryPauseSeconds: null,
        pendingManualAttempt: null,
        notFoundFinalAt: null,
        statusQueryIntervalSeconds: firstQuery,
        nextActionAt: addSeconds(now, firstQuery),
      };
      return {
        ok: true,
        decision: decide(task, next, now, {
          initiatorEvents: [
            {
              ...plainEvent(
                'closed',
                `Оператор закрыл задание без подтверждения исполнителя. Причина: «${action.reason}»`,
              ),
              reason: action.reason,
            },
          ],
        }),
      };
    }
    case 'resume': {
      const reopened: TaskRules = {
        ...task,
        closed: false,
        closedAt: null,
        closeReason: null,
        notFoundFinalAt: null,
        nextActionAt: now,
        statusQueryIntervalSeconds: null,
        deliveryStartedAt: now,
      };
      const next: TaskRules =
        task.infoKind === 'none'
          ? {
              ...reopened,
              formatStopped: false,
              failingSince: null,
              retryPauseSeconds: null,
              pendingManualAttempt: 'resume',
            }
          : reopened;
      return {
        ok: true,
        decision: decide(task, next, now, {
          initiatorEvents: [plainEvent('resumed', 'Оператор возобновил доставку задания')],
        }),
      };
    }
    case 'resolve':
      return { ok: true, decision: decide(task, task, now, { queueRecordsChanged: true }) };
  }
}
