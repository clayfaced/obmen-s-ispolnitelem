import { operatorTaskCardSchema, queueRecordResolutionSchema } from '@obmen/contracts';
import { useMutation } from '@tanstack/react-query';
import { useCallback } from 'react';
import { apiRequest } from '@/shared/api';
import {
  refusalMessage,
  type TaskActionResult,
  useRefreshOperatorQueue,
  useSettleTaskAction,
} from './task-action';

/** `POST /api/operator/queue-records/{id}/resolve` — и для записи на задании, и без задания. */
function resolvePath(recordId: string): string {
  return `/api/operator/queue-records/${encodeURIComponent(recordId)}/resolve`;
}

/** Ответ на разбор записи на задании: карточка в нём есть всегда. */
const resolvedOnTaskSchema = queueRecordResolutionSchema.extend({ card: operatorTaskCardSchema });

export interface ResolveRecordRequest {
  /** Задание записи: его карточку действие обновляет. */
  number: number;
  recordId: string;
  /** Версия карточки, которую видел оператор (ADR-0013), и обязательный комментарий. */
  body: { version: number; comment: string };
}

/**
 * «Отметить разобранным» запись очереди на задании: `POST /api/operator/queue-records/{id}/resolve`
 * с версией карточки и комментарием. Кэш и итог — общим порядком действия над заданием; строка
 * итога — «Отмечено разобранным: <вид записи>».
 */
export function useResolveRecord(): (request: ResolveRecordRequest) => Promise<TaskActionResult> {
  const settle = useSettleTaskAction();
  const { mutateAsync } = useMutation({
    mutationFn: ({ recordId, body }: ResolveRecordRequest) =>
      apiRequest(resolvePath(recordId), { method: 'POST', body, schema: resolvedOnTaskSchema }),
  });

  return useCallback(
    (request) =>
      settle(
        request.number,
        mutateAsync(request).then(({ card, record }) => ({
          card,
          text: `Отмечено разобранным: ${record.kindLabel}`,
          ok: true,
        })),
      ),
    [mutateAsync, settle],
  );
}

/** Итог разбора записи без задания: карточки у неё нет. */
export type ResolveWithoutTaskResult = { kind: 'done' } | { kind: 'refused'; message: string };

/**
 * «Отметить разобранным» расхождение по операции, которой у нас нет: только комментарий,
 * версии карточки нет. Очередь и счётчики перечитываются в любом случае.
 */
export function useResolveRecordWithoutTask(): (
  recordId: string,
  comment: string,
) => Promise<ResolveWithoutTaskResult> {
  const refreshQueue = useRefreshOperatorQueue();
  const { mutateAsync } = useMutation({
    mutationFn: ({ recordId, comment }: { recordId: string; comment: string }) =>
      apiRequest(resolvePath(recordId), {
        method: 'POST',
        body: { comment },
        schema: queueRecordResolutionSchema,
      }),
  });

  return useCallback(
    async (recordId, comment) => {
      try {
        await mutateAsync({ recordId, comment });
        return { kind: 'done' };
      } catch (error) {
        return { kind: 'refused', message: refusalMessage(error) };
      } finally {
        refreshQueue();
      }
    },
    [mutateAsync, refreshQueue],
  );
}
