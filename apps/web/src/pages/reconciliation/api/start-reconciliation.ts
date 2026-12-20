import {
  type ReconciliationRun,
  reconciliationRunSchema,
  type StartReconciliationRequest,
} from '@obmen/contracts';
import { apiRequest } from '@/shared/api';

/** Запуск сверки за период: сверка идёт прямо в запросе, ответ — запуск с итогами. */
export function startReconciliation(body: StartReconciliationRequest): Promise<ReconciliationRun> {
  return apiRequest('/api/operator/reconciliations', {
    method: 'POST',
    body,
    schema: reconciliationRunSchema,
  });
}
