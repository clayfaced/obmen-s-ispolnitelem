import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PlayIcon } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { reconciliationRunQuery } from '@/shared/api';
import { reconciliationRunPath } from '@/shared/config/routes';
import { type DayPeriod, periodToInstants } from '@/shared/lib/period';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button } from '@/shared/ui/button';
import { PeriodPicker } from '@/shared/ui/period-picker';
import { Spinner } from '@/shared/ui/spinner';
import { RECONCILIATION_RUNS_KEY } from '../api/reconciliation-runs';
import { startReconciliation } from '../api/start-reconciliation';
import { RunHistory } from './RunHistory';

/** Сегодня: обычная сверка — за день, который ещё идёт. */
function today(): DayPeriod {
  const now = new Date();
  return { from: now, to: now };
}

/**
 * «Сверка» (ADR-0009): оператор выбирает период и запускает сверку. Она идёт прямо в запросе —
 * пока сверка идёт, кнопка занята. Готовый запуск открывается своей страницей с итогами.
 * Ниже — история запусков: кто, когда, за какой период и что осталось разобрать.
 */
export function ReconciliationPage() {
  const [period, setPeriod] = useState<DayPeriod>(today);
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const start = useMutation({
    mutationFn: () => {
      const { from, to } = periodToInstants(period);
      return startReconciliation({ from: from ?? '', to: to ?? '' });
    },
    onSuccess: (run) => {
      queryClient.setQueryData(reconciliationRunQuery(run.id).queryKey, run);
      void queryClient.invalidateQueries({ queryKey: RECONCILIATION_RUNS_KEY });
      void navigate(reconciliationRunPath(run.id));
    },
  });

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Сверка</h1>

      <section
        aria-label="Запуск сверки"
        className="flex flex-col gap-3 rounded-lg border p-4"
        aria-busy={start.isPending}
      >
        <p className="max-w-prose text-sm text-muted-foreground">
          Задания, созданные за период, сравниваются с операциями исполнителя. Сведения, которые не
          противоречат нашим, применяются сами, остальное — расхождения.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <PeriodPicker
            label="Создано"
            placeholder="Период создания"
            clearable={false}
            value={period}
            onValueChange={({ from, to }) => {
              if (from !== null && to !== null) setPeriod({ from, to });
            }}
          />
          <Button disabled={start.isPending} onClick={() => start.mutate()}>
            {start.isPending ? (
              <Spinner data-icon="inline-start" />
            ) : (
              <PlayIcon data-icon="inline-start" />
            )}
            {start.isPending ? 'Сверка идёт…' : 'Запустить сверку'}
          </Button>
        </div>
        {start.isError && <ApiErrorAlert error={start.error} />}
      </section>

      <RunHistory />
    </div>
  );
}
