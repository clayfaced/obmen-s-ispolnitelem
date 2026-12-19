import { addSeconds, decide, type Decision, type RuleContext } from './decision.js';
import { OPERATOR_ACTIONS, type OperatorActionKind, type TaskRules } from './model.js';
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

/** Почему действие недоступно, текстом для оператора; null — доступно (ADR-0016). */
function refusal(
  task: TaskRules,
  action: OperatorActionKind,
  options: ActionOptions,
): string | null {
  const status = statusOf(task);
  switch (action) {
    case 'retry_now':
      switch (status) {
        case 'sending':
          return null;
        case 'accepted':
          return 'Исполнитель уже принял задание: повторная отправка ничего не ускорит и ничего нового не скажет. Чтобы узнать исход, нажмите «Запросить состояние».';
        case 'done':
          return 'Результат уже получен — отправлять нечего.';
        case 'rejected':
          return 'Отклонённое задание повторно не отправляется: исправить его может только инициатор, создав исправленное задание.';
        case 'closed':
          return 'Задание снято с контроля. Чтобы снова отправлять его, нажмите «Возобновить доставку».';
      }
      break;
    case 'query_state':
      return null;
    case 'consider_done':
      switch (status) {
        case 'sending':
        case 'accepted':
          return null;
        case 'done':
          return 'Задание уже выполнено: результат получен от исполнителя.';
        case 'rejected':
          return 'Исполнитель отказал, дальше решает инициатор. Снимать с контроля нечего.';
        case 'closed':
          return 'Задание уже закрыто без подтверждения.';
      }
      break;
    case 'resume':
      return status === 'closed'
        ? null
        : 'Возобновить можно только задание в статусе «Закрыто без подтверждения».';
    case 'resolve':
      return options.hasOpenQueueRecords
        ? null
        : 'Отмечать нечего. «Долго не доставляется», «Нет результата» и «Ошибка формата» снимаются сами, когда причина исчезает. Разбирать вручную нужно только противоречия, сведения после закрытия и расхождения.';
  }
  return null;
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
              kind: 'closed',
              text: `Оператор закрыл задание без подтверждения исполнителя. Причина: «${action.reason}»`,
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
          initiatorEvents: [{ kind: 'resumed', text: 'Оператор возобновил доставку задания' }],
        }),
      };
    }
    case 'resolve':
      return { ok: true, decision: decide(task, task, now, { queueRecordsResolved: true }) };
  }
}
