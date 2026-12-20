import { operatorTaskCardSchema, queueRecordResolutionSchema } from '@obmen/contracts';
import { useMutation } from '@tanstack/react-query';
import { useCallback } from 'react';
import { apiRequest } from '@/shared/api';
import { type TaskActionResult, useSettleTaskAction } from './task-action';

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
      apiRequest(`/api/operator/queue-records/${encodeURIComponent(recordId)}/resolve`, {
        method: 'POST',
        body,
        schema: resolvedOnTaskSchema,
      }),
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
