import type { ExecutorOperationSnapshot, ReconciledTaskSnapshot } from '@obmen/contracts';
import type { OperationState } from '../exchange/executor-contract.js';

/** Наше задание до сверки, как оно хранится в несовпадении: без подписей, их добавляет чтение. */
export type StoredTaskSnapshot = Omit<ReconciledTaskSnapshot, 'statusLabel' | 'techStateLabel'>;

/** Операция исполнителя: снимок для несовпадения и исходный вид для сведений исполнителя. */
export interface StoredExecutorOperation {
  /** Состояние операции, как его прислал исполнитель. */
  raw: OperationState;
  view: Omit<ExecutorOperationSnapshot, 'stateLabel'>;
}
