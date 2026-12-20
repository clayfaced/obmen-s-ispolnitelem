import type { ReconciliationMismatch } from '@obmen/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useResolveRecord, useResolveRecordWithoutTask } from '@/features/operator-action';
import { reconciliationRunQuery } from '@/shared/api';

/** Итог разбора: сделано или почему нет — одной строкой для оператора. */
export type MismatchResolveOutcome = { ok: true } | { ok: false; message: string };

/**
 * «Отметить разобранным» расхождение со страницы запуска — тот же разбор записи очереди, что
 * в карточке (ADR-0016). Расхождение по заданию — действие над заданием с версией карточки,
 * которую страница получила вместе с запуском (ADR-0013); без задания — только комментарий.
 * После разбора запуск перечитывается: разбор виден в строке.
 */
export function useResolveMismatch(runId: string) {
  const queryClient = useQueryClient();
  const resolveOnTask = useResolveRecord();
  const resolveWithoutTask = useResolveRecordWithoutTask();

  return useMutation({
    mutationFn: async ({
      mismatch,
      comment,
    }: {
      mismatch: ReconciliationMismatch;
      comment: string;
    }): Promise<MismatchResolveOutcome> => {
      const recordId = mismatch.record?.id;
      if (recordId === undefined) {
        return { ok: false, message: 'У несовпадения нет записи очереди' };
      }
      const result =
        mismatch.taskNumber !== null && mismatch.taskVersion !== null
          ? await resolveOnTask({
              number: mismatch.taskNumber,
              recordId,
              body: { version: mismatch.taskVersion, comment },
            })
          : await resolveWithoutTask(recordId, comment);
      return result.kind === 'done' ? { ok: true } : { ok: false, message: result.message };
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: reconciliationRunQuery(runId).queryKey }),
  });
}
