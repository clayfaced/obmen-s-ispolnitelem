import type { TaskRules } from './model.js';

/**
 * Поля правил нового задания. Срок первого действия — «сейчас»: модуль пишет задание
 * и этот срок одной транзакцией (ADR-0020).
 */
export function createTask(now: Date): TaskRules {
  return {
    infoKind: 'none',
    closed: false,
    formatStopped: false,
    infoSeq: 0,
    infoSource: null,
    receiptAt: null,
    paymentDocument: null,
    executedAt: null,
    rejectionCode: null,
    rejectionText: null,
    closedAt: null,
    closeReason: null,
    everClosed: false,
    techStateSince: now,
    deliveryStartedAt: now,
    nextActionAt: now,
    retryPauseSeconds: null,
    statusQueryIntervalSeconds: null,
    failingSince: null,
    lastAttemptExpiresAt: null,
    pendingManualAttempt: null,
    notFoundFinalAt: null,
  };
}
