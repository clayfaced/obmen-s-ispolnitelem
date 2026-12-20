import type { ExecutorOperationSnapshot, ReconciledTaskSnapshot } from '@obmen/contracts';
import type { OperationState } from '../exchange/executor-contract.js';
import { type ExecutorInfo, statusOf, type TaskRules, techStateOf } from '../rules/index.js';

/** Наше задание до сверки, как оно хранится в несовпадении: без подписей, их добавляет чтение. */
export type StoredTaskSnapshot = Omit<ReconciledTaskSnapshot, 'statusLabel' | 'techStateLabel'>;

/** Операция исполнителя: снимок для несовпадения и исходный вид для сведений исполнителя. */
export interface StoredExecutorOperation {
  /** Состояние операции, как его прислал исполнитель. */
  raw: OperationState;
  view: Omit<ExecutorOperationSnapshot, 'stateLabel'>;
}

/**
 * Операция исполнителя, как её увидела сверка. Счётчик исполнений — из списка за период;
 * `null` — операция найдена запросом состояния, а он счётчика не сообщает.
 */
export function operationSnapshot(
  info: ExecutorInfo,
  raw: OperationState,
  executionCount: number | null,
): StoredExecutorOperation {
  return {
    raw,
    view: {
      state: raw.state,
      registeredAt: raw.registeredAt,
      lastMessageNumber: info.seq,
      executionCount,
      result:
        info.kind === 'result'
          ? { paymentDocument: info.paymentDocument, executedAt: info.executedAt.toISOString() }
          : null,
      rejection:
        info.kind === 'rejection' ? { code: info.reasonCode, text: info.reasonText } : null,
    },
  };
}

/** Наше задание, каким сверка его увидела до применения сведений. */
export function taskSnapshot(rules: TaskRules): StoredTaskSnapshot {
  return {
    status: statusOf(rules),
    techState: techStateOf(rules),
    receiptAt: rules.receiptAt?.toISOString() ?? null,
    result:
      rules.infoKind === 'result' && rules.paymentDocument !== null && rules.executedAt !== null
        ? { paymentDocument: rules.paymentDocument, executedAt: rules.executedAt.toISOString() }
        : null,
    rejection:
      rules.infoKind === 'rejection' && rules.rejectionCode !== null
        ? { code: rules.rejectionCode, text: rules.rejectionText ?? '' }
        : null,
  };
}
