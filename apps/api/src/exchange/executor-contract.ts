import { z } from 'zod';
import type { ExecutorInfo } from '../rules/index.js';

/**
 * Формы ответов исполнителя по описанию контракта (ADR-0018, `openapi.yaml` эмулятора).
 * Схемы написаны в приложении отдельно: общего кода с эмулятором нет, как с настоящим внешним
 * сервисом. Поля, которых нет в описании, пропускаются.
 */

const isoTime = z.iso.datetime({ offset: true });

/** Состояние операции: одинаково в ответе на попытку и на запрос состояния. */
export const operationStateSchema = z.object({
  operationKey: z.uuid(),
  state: z.enum(['accepted', 'executed', 'rejected']),
  lastMessageNumber: z.int().min(1),
  registeredAt: isoTime,
  result: z.object({ paymentDocumentNumber: z.string().min(1), executedAt: isoTime }).nullable(),
  rejection: z.object({ code: z.string(), message: z.string().min(1) }).nullable(),
});
export type OperationState = z.infer<typeof operationStateSchema>;

/** `200` на попытку: квитанция, отказ по содержанию или «попытка просрочена». */
export const attemptResponseSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('receipt'), operation: operationStateSchema }),
  z.object({ outcome: z.literal('rejected'), operation: operationStateSchema }),
  z.object({ outcome: z.literal('attempt_expired') }),
]);

/** Ошибка контракта: `error` — код для программы, `message` — текст для людей. */
export const contractErrorSchema = z.object({
  error: z.string(),
  message: z.string().optional(),
});

/**
 * Сведения исполнителя из состояния операции. `null` — состояние противоречит само себе или
 * пришло по другому ключу операции: такой ответ считается неразобранным.
 */
export function infoFromOperation(
  operation: OperationState,
  operationKey: string,
): ExecutorInfo | null {
  if (operation.operationKey.toLowerCase() !== operationKey.toLowerCase()) return null;
  const seq = operation.lastMessageNumber;
  switch (operation.state) {
    case 'accepted':
      return operation.result === null && operation.rejection === null
        ? { kind: 'receipt', seq }
        : null;
    case 'executed':
      return operation.result !== null && operation.rejection === null
        ? {
            kind: 'result',
            seq,
            paymentDocument: operation.result.paymentDocumentNumber,
            executedAt: new Date(operation.result.executedAt),
          }
        : null;
    case 'rejected':
      return operation.rejection !== null && operation.result === null
        ? {
            kind: 'rejection',
            seq,
            reasonCode: operation.rejection.code,
            reasonText: operation.rejection.message,
          }
        : null;
  }
}
