import {
  type CreateTaskRequest,
  type InitiatorTaskCard,
  initiatorTaskCardSchema,
} from '@obmen/contracts';
import { apiRequest } from '@/shared/api';

/** Создаёт задание. Повторная отправка с тем же ключом отдаёт уже созданное (ADR-0003). */
export function createTask(request: CreateTaskRequest): Promise<InitiatorTaskCard> {
  return apiRequest('/api/initiator/tasks', {
    method: 'POST',
    body: request,
    schema: initiatorTaskCardSchema,
  });
}
