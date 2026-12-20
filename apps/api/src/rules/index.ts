/**
 * Ядро правил (ADR-0023): модель состояний задания на чистом TypeScript, без NestJS, БД и сети.
 * Модуль читает строку задания под блокировкой, передаёт её ядру вместе с событием и текущим
 * временем, получает решение и записывает его.
 */
export * from './model.js';
export { statusOf, techStateOf } from './status.js';
export { createTask } from './task.js';
export { afterColon, rejectionPhrase } from './phrase.js';
export {
  addSeconds,
  type Decision,
  type InitiatorEvent,
  type NewQueueRecord,
  type RuleContext,
} from './decision.js';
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
  alreadyResolvedRefusal,
  checkOperatorAction,
  operatorActions,
  quickAction,
  type ActionAvailability,
  type ActionContext,
  type ActionOptions,
  type ActionResult,
  type OperatorAction,
} from './actions.js';
export {
  alreadyResolved,
  DISCREPANCY_CATEGORIES,
  RECONCILIATION_CATEGORIES,
  discrepanciesQueued,
  reconcileOperation,
  reconcileTask,
  type CriticalDiscrepancyCategory,
  type DiscrepancyCategory,
  type ExecutorOperation,
  type ReconciliationCategory,
  type ReconciliationItem,
  type TaskReconciliation,
} from './reconciliation.js';
export {
  STATE_REASON_RULES,
  stateReasons,
  type StateReasonEntry,
  type StateReasonRule,
} from './reasons.js';
export {
  CLOSED_TASK_WARNING,
  initiatorView,
  renderText,
  type InitiatorFact,
  type InitiatorView,
  type InitiatorViewContext,
  type InitiatorWarning,
} from './initiator.js';
