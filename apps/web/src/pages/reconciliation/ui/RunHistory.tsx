import { CRITICAL_MISMATCH_CATEGORIES, type ReconciliationRunSummary } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { CheckIcon, HistoryIcon } from 'lucide-react';
import { useId } from 'react';
import { Link, useNavigate } from 'react-router';
import { RunStateBadge } from '@/entities/reconciliation-run';
import { reconciliationRunPath } from '@/shared/config/routes';
import { formatShortDateTime } from '@/shared/lib/format';
import { formatPeriod } from '@/shared/lib/period';
import { useSearchState } from '@/shared/lib/use-search-state';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Badge } from '@/shared/ui/badge';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/shared/ui/empty';
import { Freshness } from '@/shared/ui/freshness';
import {
  createServerColumnHelper,
  ServerTable,
  ServerTablePagination,
  useServerTable,
  useServerTablePages,
} from '@/shared/ui/server-table';
import { reconciliationRunsQuery } from '../api/reconciliation-runs';
import { historySearchCodec, toApiQuery } from '../model/history-search';

const NO_ROWS: ReconciliationRunSummary[] = [];
const rowId = (run: ReconciliationRunSummary) => run.id;
const countFormat = new Intl.NumberFormat('ru-RU');

const column = createServerColumnHelper<ReconciliationRunSummary>();

/** Кольцо фокуса ссылки в таблице: строка таблицы рамку не рисует. */
const LINK =
  'font-medium tabular-nums underline-offset-4 outline-none hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-foreground';

/**
 * История запусков (ADR-0014): когда и кто запустил, за какой период, итог и сколько найденных
 * расхождений ещё не разобрано. Время запуска — ссылка на его страницу; щелчок по строке ведёт
 * туда же. На узком экране «Запустил» уходит, а период встаёт под время запуска.
 */
const columns = column.columns([
  column.accessor('startedAt', {
    id: 'startedAt',
    header: 'Запуск',
    enableSorting: false,
    meta: { width: 'w-32 sm:w-44' },
    cell: ({ row }) => (
      <div className="flex flex-col gap-0.5 whitespace-normal">
        <Link to={reconciliationRunPath(row.original.id)} className={LINK}>
          {formatShortDateTime(row.original.startedAt)}
        </Link>
        {/* На узком экране период — под временем запуска. */}
        <span className="type-table-secondary text-muted-foreground sm:hidden">
          {periodOf(row.original)}
        </span>
      </div>
    ),
  }),
  column.accessor('from', {
    id: 'period',
    header: 'Период',
    enableSorting: false,
    meta: { width: 'w-44', className: 'max-sm:hidden' },
    cell: ({ row }) => <span className="whitespace-normal">{periodOf(row.original)}</span>,
  }),
  column.accessor((run) => run.startedBy.name, {
    id: 'startedBy',
    header: 'Запустил',
    enableSorting: false,
    meta: { width: 'w-44', className: 'max-md:hidden' },
    cell: ({ getValue }) => <span className="block whitespace-normal">{getValue()}</span>,
  }),
  column.display({
    id: 'totals',
    header: 'Итог',
    cell: ({ row }) => <RunTotals run={row.original} />,
  }),
  column.accessor('unresolved', {
    id: 'unresolved',
    header: 'Не разобрано',
    enableSorting: false,
    meta: { width: 'w-28 sm:w-32', align: 'end' },
    cell: ({ row }) => <Unresolved run={row.original} />,
  }),
]);

/** Период запуска днями: конец периода не входит в него, последний день — накануне. */
function periodOf(run: ReconciliationRunSummary): string {
  return formatPeriod({ from: new Date(run.from), to: new Date(Date.parse(run.to) - 1) });
}

/**
 * Итог одной строкой: совпало, применено, расхождений и критических; у незавершённого — состояние.
 * Критические красные, пока у запуска есть неразобранное; всё разобрано — отметка серая, как
 * у разобранного критического на странице запуска.
 */
function RunTotals({ run }: { run: ReconciliationRunSummary }) {
  if (run.state !== 'completed') {
    return <RunStateBadge run={run} />;
  }
  const { totals } = run;
  if (totals === null) return null;
  const critical = CRITICAL_MISMATCH_CATEGORIES.reduce(
    (sum, category) => sum + totals[category],
    0,
  );
  const parts = [
    `совпадает ${countFormat.format(totals.match)}`,
    `применено ${countFormat.format(totals.applied)}`,
    `расхождений ${countFormat.format(run.discrepancies)}`,
    ...(totals.already_resolved > 0
      ? [`уже разобрано ${countFormat.format(totals.already_resolved)}`]
      : []),
  ];
  return (
    <span className="whitespace-normal">
      {critical > 0 && (
        <Badge
          variant={run.unresolved === 0 ? 'outline' : 'destructive'}
          className="mr-1.5 align-text-bottom"
        >
          критических {countFormat.format(critical)}
        </Badge>
      )}
      {parts.join(' · ')}
    </span>
  );
}

/** Сколько расхождений запуска ещё в очереди: «2 из 3», «всё разобрано» или прочерк. */
function Unresolved({ run }: { run: ReconciliationRunSummary }) {
  if (run.discrepancies === 0) return <span className="text-muted-foreground">—</span>;
  if (run.unresolved === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-muted-foreground">
        <CheckIcon className="size-4" aria-hidden />
        всё разобрано
      </span>
    );
  }
  return (
    <span className="font-medium tabular-nums">
      {countFormat.format(run.unresolved)} из {countFormat.format(run.discrepancies)}
    </span>
  );
}

/**
 * «История запусков» под панелью запуска (вариант C этапа 6): плотная таблица, новые первыми,
 * страница — в адресе. Опрашивается, как и другие списки: запуск другого оператора появится сам.
 */
export function RunHistory() {
  const [search, update] = useSearchState(historySearchCodec);
  const navigate = useNavigate();
  const headingId = useId();
  const runs = useQuery(reconciliationRunsQuery(toApiQuery(search)));

  const total = runs.data?.total;
  const table = useServerTable({
    columns,
    data: runs.data?.items ?? NO_ROWS,
    rowCount: total ?? 0,
    getRowId: rowId,
    ...useServerTablePages(search, update, total),
  });

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 pt-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id={headingId} className="type-section-title font-semibold">
          История запусков
        </h2>
        <Freshness updatedAt={runs.dataUpdatedAt} failed={runs.isRefetchError} error={runs.error} />
      </div>
      {runs.isLoadingError ? (
        <ApiErrorAlert error={runs.error} onRetry={() => void runs.refetch()} />
      ) : (
        <>
          <div className="rounded-lg border">
            <ServerTable
              table={table}
              label="История запусков сверки"
              loading={runs.isPending}
              pending={runs.isPlaceholderData}
              onRowClick={(run) => void navigate(reconciliationRunPath(run.id))}
              empty={
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <HistoryIcon />
                    </EmptyMedia>
                    <EmptyTitle>Сверку ещё не запускали</EmptyTitle>
                  </EmptyHeader>
                </Empty>
              }
            />
          </div>
          {total !== undefined && total > 0 && (
            <ServerTablePagination table={table} total={total} />
          )}
        </>
      )}
    </section>
  );
}
