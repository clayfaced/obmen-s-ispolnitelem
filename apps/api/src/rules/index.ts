/**
 * Ядро правил (ADR-0023): модель состояний задания на чистом TypeScript, без NestJS, БД и сети.
 * Модуль читает строку задания под блокировкой, передаёт её ядру вместе с событием и текущим
 * временем, получает решение и записывает его.
 */
export * from './model.js';
export { statusOf, techStateOf } from './status.js';
export { createTask } from './task.js';
export type { Decision, InitiatorEvent, NewQueueRecord, RuleContext } from './decision.js';
export { applyInfo, judgeInfo, type InfoDecision, type InfoEvent } from './info.js';
export {
  applyAttemptOutcome,
  applyStatusQueryOutcome,
  dropNextAction,
  dueAction,
  isFinalNotFound,
  startAttempt,
  type AttemptDecision,
  type AttemptEvent,
  type AttemptOutcome,
  type AttemptStart,
  type DueAction,
  type StatusQueryDecision,
  type StatusQueryEvent,
  type StatusQueryOutcome,
  type StatusQueryRecordedOutcome,
} from './schedule.js';
export {
  applyOperatorAction,
  checkOperatorAction,
  operatorActions,
  type ActionAvailability,
  type ActionContext,
  type ActionOptions,
  type ActionResult,
  type OperatorAction,
} from './actions.js';
export { stateReasons, type StateReasonEntry } from './reasons.js';
export {
  initiatorView,
  renderText,
  type InitiatorView,
  type InitiatorViewContext,
} from './initiator.js';
