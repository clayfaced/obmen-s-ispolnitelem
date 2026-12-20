import type { CompletionReport, CompletionReportRow } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { cn } from 'cn';
import { DownloadIcon } from 'lucide-react';
import { type ReactNode, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { initiatorTaskPath } from '@/shared/config/routes';
import { formatAmount } from '@/shared/lib/format';
import { useSearchState } from '@/shared/lib/use-search-state';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { ActionButton } from '@/shared/ui/action-button';
import { Empty, EmptyHeader, EmptyTitle } from '@/shared/ui/empty';
import { Freshness } from '@/shared/ui/freshness';
import { PeriodPicker } from '@/shared/ui/period-picker';
import {
  ServerTable,
  ServerTablePagination,
  useServerTable,
  useServerTablePages,
} from '@/shared/ui/server-table';
import { Skeleton } from '@/shared/ui/skeleton';
import { completionReportQuery } from '../api/completion-report';
import { completionReportCsv, completionReportFileName, downloadCsv } from '../model/report-csv';
import { completionReportSearchCodec, toApiQuery } from '../model/report-search';
import { reportColumns } from './report-columns';

const NO_ROWS: CompletionReportRow[] = [];

const rowId = (row: CompletionReportRow) => String(row.number);

const countFormat = new Intl.NumberFormat('ru-RU');

/**
 * «Отчёт о выполнении» (вариант A этапа 6, как «Мои задания»): период панелью над таблицей,
 * итог по количеству и сумме и выгрузка в CSV. В отчёте только задания «Выполнено» (ADR-0004).
 * Отчёт приходит целиком одним ответом: таблица делит его на страницы сама, CSV собирается
 * из всех строк. Период и страница лежат в адресе, отчёт опрашивается раз в 5 с.
 */
export function CompletionReportPage() {
  const navigate = useNavigate();
  const [search, update] = useSearchState(completionReportSearchCodec);
  const report = useQuery(completionReportQuery(toApiQuery(search)));

  const items = report.data?.items ?? NO_ROWS;
  const total = report.data === undefined ? undefined : items.length;
  const { page, size } = search;

  // Страница таблицы — срез строк отчёта; ссылка на него меняется только вместе с ответом.
  const pageRows = useMemo(() => items.slice((page - 1) * size, page * size), [items, page, size]);

  const table = useServerTable({
    columns: reportColumns,
    data: pageRows,
    rowCount: total ?? 0,
    getRowId: rowId,
    ...useServerTablePages(search, update, total),
  });

  // Пока грузится отчёт за новый период, на экране прежний: выгружать его под новым именем нельзя.
  const ready = report.data !== undefined && !report.isPlaceholderData;
  const downloadUnavailable = report.isLoadingError
    ? 'Отчёт не загрузился'
    : !ready
      ? 'Отчёт загружается'
      : items.length === 0
        ? 'За этот период выгружать нечего'
        : null;

  function download() {
    if (report.data === undefined) return;
    downloadCsv(completionReportCsv(report.data.items), completionReportFileName(search.period));
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="type-page-title font-semibold">Отчёт о выполнении</h1>
        <Freshness
          updatedAt={report.dataUpdatedAt}
          failed={report.isRefetchError}
          error={report.error}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Фильтры">
          <PeriodPicker
            label="Время исполнения"
            placeholder="Период исполнения"
            clearable={false}
            value={search.period}
            onValueChange={({ from, to }) => {
              if (from !== null && to !== null) update({ period: { from, to }, page: 1 });
            }}
          />
        </div>
        {/* Главное действие отчёта — справа в ряду фильтров. Недоступная кнопка остаётся
            на месте и в порядке Tab, причина — в подсказке (DESIGN.md, «Кнопки»). */}
        <ActionButton unavailableReason={downloadUnavailable} onClick={download}>
          <DownloadIcon data-icon="inline-start" />
          Скачать CSV
        </ActionButton>
      </div>

      {report.isLoadingError ? (
        <ApiErrorAlert error={report.error} onRetry={() => void report.refetch()} />
      ) : (
        <>
          <ReportTotal total={report.data?.total} pending={report.isPlaceholderData} />
          <div className="rounded-lg border">
            <ServerTable
              table={table}
              label="Отчёт о выполнении"
              loading={report.isPending}
              pending={report.isPlaceholderData}
              onRowClick={(row) => void navigate(initiatorTaskPath(row.number))}
              empty={
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>За этот период выполненных заданий нет</EmptyTitle>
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
    </div>
  );
}

/** Итог отчёта над таблицей: сколько заданий выполнено за период и на какую сумму. */
function ReportTotal({
  total,
  pending,
}: {
  total: CompletionReport['total'] | undefined;
  pending: boolean;
}) {
  return (
    <section aria-label="Итог">
      <dl
        className={cn(
          'flex flex-wrap gap-x-10 gap-y-2 transition-opacity duration-200',
          pending && 'opacity-60',
        )}
      >
        <TotalValue term="Заданий">
          {total === undefined ? (
            <Skeleton className="h-8 w-16" />
          ) : (
            countFormat.format(total.count)
          )}
        </TotalValue>
        <TotalValue term="Сумма">
          {total === undefined ? (
            <Skeleton className="h-8 w-40" />
          ) : (
            formatAmount(total.amountKopecks)
          )}
        </TotalValue>
      </dl>
    </section>
  );
}

function TotalValue({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-sm text-muted-foreground">{term}</dt>
      <dd className="type-card-title font-semibold">{children}</dd>
    </div>
  );
}
