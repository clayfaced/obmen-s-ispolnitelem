import { queueRecordResolutionSchema, type ReconciliationMismatch } from '@obmen/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useResolveRecord } from '@/entities/operator-action';
import {
  ApiError,
  apiRequest,
  operatorCountersQuery,
  operatorQueueQuery,
  reconciliationRunQuery,
} from '@/shared/api';

/** Итог разбора: сделано или почему нет — одной строкой для оператора. */
export type MismatchResolveOutcome = { ok: true } | { ok: false; message: string };

/**
 * «Отметить разобранным» расхождение со страницы запуска — тот же
 * `POST /api/operator/queue-records/{id}/resolve`, что в карточке (ADR-0016). Расхождение
 * по заданию — действие над заданием с версией карточки, которую страница получила вместе
 * с запуском (ADR-0013): кэш карточки и очереди — общим порядком. Без задания — только
 * комментарий. После разбора запуск перечитывается: разбор виден в строке.
 */
export function useResolveMismatch(runId: string) {
  const queryClient = useQueryClient();
  const resolveOnTask = useResolveRecord();

  return useMutation({
    mutationFn: async ({
      mismatch,
      comment,
    }: {
      mismatch: ReconciliationMismatch;
      comment: string;
    }): Promise<MismatchResolveOutcome> => {
      const recordId = mismatch.record?.id;
      if (recordId === undefined)
        return { ok: false, message: 'У несовпадения нет записи очереди' };
      if (mismatch.taskNumber !== null && mismatch.taskVersion !== null) {
        const result = await resolveOnTask({
          number: mismatch.taskNumber,
          recordId,
          body: { version: mismatch.taskVersion, comment },
        });
        return result.kind === 'done' ? { ok: true } : { ok: false, message: result.message };
      }
      try {
        await apiRequest(`/api/operator/queue-records/${encodeURIComponent(recordId)}/resolve`, {
          method: 'POST',
          body: { comment },
          schema: queueRecordResolutionSchema,
        });
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          message: error instanceof ApiError ? error.message : 'Что-то пошло не так',
        };
      } finally {
        void queryClient.invalidateQueries({ queryKey: operatorQueueQuery.queryKey });
        void queryClient.invalidateQueries({ queryKey: operatorCountersQuery.queryKey });
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: reconciliationRunQuery(runId).queryKey }),
  });
}
