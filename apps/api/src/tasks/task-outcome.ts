import type { TaskRules } from '../rules/index.js';

/**
 * Итог и закрытие задания так, как их показывают карточки инициатора и оператора: результат
 * и отказ — из последних применённых сведений, закрытие — пока задание закрыто.
 */
export function outcomeOf(rules: TaskRules) {
  return {
    result:
      rules.infoKind === 'result' && rules.paymentDocument !== null && rules.executedAt !== null
        ? { paymentDocument: rules.paymentDocument, executedAt: rules.executedAt.toISOString() }
        : null,
    rejection:
      rules.infoKind === 'rejection'
        ? { code: rules.rejectionCode ?? '', text: rules.rejectionText ?? '' }
        : null,
    closure:
      rules.closed && rules.closedAt !== null
        ? { closedAt: rules.closedAt.toISOString(), reason: rules.closeReason ?? '' }
        : null,
  };
}
