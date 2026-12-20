import {
  type PageSize,
  RECONCILIATION_INTERRUPTED_AFTER_MINUTES,
  type ReconciliationMismatch,
  type ReconciliationRun,
  type ReconciliationState,
} from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { functionalUpdate, type OnChangeFn, type PaginationState } from '@tanstack/react-table';
import type { VariantProps } from 'class-variance-authority';
import { cn } from 'cn';
import { CircleAlertIcon, CircleCheckIcon, PlayIcon, TriangleAlertIcon } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError, reconciliationRunQuery } from '@/shared/api';
import { routes } from '@/shared/config/routes';
import { formatPeriod } from '@/shared/lib/period';
import { useSearchState } from '@/shared/lib/use-search-state';
import { Alert, AlertDescription, AlertTitle } from '@/shared/ui/alert';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Badge, type badgeVariants } from '@/shared/ui/badge';
import { buttonVariants } from '@/shared/ui/button';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/shared/ui/empty';
import { Freshness } from '@/shared/ui/freshness';
import { Moment } from '@/shared/ui/moment';
import { ServerTable, ServerTablePagination, useServerTable } from '@/shared/ui/server-table';
import { Skeleton } from '@/shared/ui/skeleton';
import { Spinner } from '@/shared/ui/spinner';
import { type MismatchResolveOutcome, useResolveMismatch } from '../model/resolve-mismatch';
import { type RunSearch, runSearchCodec } from '../model/run-search';
import { CategoryRail } from './CategoryRail';
import { MismatchDetails } from './MismatchDetails';
import { ExpansionContext, mismatchColumns } from './mismatch-columns';

const rowId = (mismatch: ReconciliationMismatch) => mismatch.id;

const STATE_VARIANTS: Record<ReconciliationState, VariantProps<typeof badgeVariants>['variant']> = {
  running: 'secondary',
  completed: 'outline',
  failed: 'destructive',
  interrupted: 'destructive',
};

/** Раскрытое несовпадение и открыта ли в нём форма комментария. */
interface OpenRow {
  id: string;
  resolving: boolean;
}

/**
 * Страница запуска сверки (ADR-0009, ADR-0014) по варианту C этапа 6: кто и за какой период
 * запустил сверку, итог по категориям колонкой слева, несовпадения плотной таблицей —
 * критические первыми и отмечены. Щелчок по строке или Enter на номере задания раскрывает
 * несовпадение: обе стороны, как их увидела сверка, и разбор; неразобранное расхождение
 * отмечается разобранным тут же. Категория и страница — в адресе; `?record=` раскрывает
 * расхождение записи очереди, из которой пришёл оператор.
 */
export function ReconciliationRunPage() {
  const { id = '' } = useParams();
  const query = useQuery(reconciliationRunQuery(id));

  if (query.isPending) return <RunSkeleton />;
  if (query.isLoadingError) {
    if (query.error instanceof ApiError && query.error.status === 404) return <RunNotFound />;
    return <ApiErrorAlert error={query.error} onRetry={() => void query.refetch()} />;
  }
  return (
    <RunView
      run={query.data}
      updatedAt={query.dataUpdatedAt}
      failed={query.isRefetchError}
      error={query.error}
    />
  );
}

function RunView({
  run,
  updatedAt,
  failed,
  error,
}: {
  run: ReconciliationRun;
  updatedAt: number;
  failed: boolean;
  error: unknown;
}) {
  const [search, update] = useSearchState(runSearchCodec);
  const [open, setOpen] = useState<OpenRow | null>(() => openedFrom(run, search));
  const [refusal, setRefusal] = useState<{ id: string; message: string } | null>(null);
  const detailsPrefix = useId();
  const resolve = useResolveMismatch(run.id);
  const openId = open?.id ?? null;

  // Пришли к расхождению записи очереди: его страница таблицы, а параметр из адреса — прочь.
  useEffect(() => {
    if (search.record === null) return;
    const target = run.mismatches.find((mismatch) => mismatch.record?.id === search.record);
    const inCategory = target !== undefined && search.category === target.category;
    const rows = inCategory
      ? run.mismatches.filter((mismatch) => mismatch.category === search.category)
      : run.mismatches;
    const index = target === undefined ? -1 : rows.indexOf(target);
    update(
      {
        record: null,
        ...(index === -1
          ? {}
          : {
              category: inCategory ? search.category : null,
              page: Math.floor(index / search.size) + 1,
            }),
      },
      { replace: true },
    );
  }, [search.record, search.category, search.size, run.mismatches, update]);

  // Раскрытое при открытии расхождение — на виду, когда его страница таблицы на экране.
  const reveal = useRef(open?.id ?? null);
  useEffect(() => {
    const element =
      reveal.current === null
        ? null
        : document.getElementById(`${detailsPrefix}-${reveal.current}`);
    if (element === null) return;
    reveal.current = null;
    element.scrollIntoView({ block: 'center' });
  }, [detailsPrefix, search.page, search.category]);

  const rows = useMemo(
    () =>
      search.category === null
        ? run.mismatches
        : run.mismatches.filter((mismatch) => mismatch.category === search.category),
    [run.mismatches, search.category],
  );
  const { page, size } = search;
  const pageRows = useMemo(() => rows.slice((page - 1) * size, page * size), [rows, page, size]);
  const pagination = useMemo<PaginationState>(
    () => ({ pageIndex: page - 1, pageSize: size }),
    [page, size],
  );
  const onPaginationChange: OnChangeFn<PaginationState> = (updater) => {
    const next = functionalUpdate(updater, pagination);
    update({ page: next.pageIndex + 1, size: next.pageSize as PageSize });
  };
  // Страницы из адреса нет (строк меньше): последняя страница.
  useEffect(() => {
    if (rows.length === 0) return;
    const lastPage = Math.ceil(rows.length / size);
    if (page > lastPage) update({ page: lastPage }, { replace: true });
  }, [rows.length, page, size, update]);

  const toggle = useCallback((mismatch: ReconciliationMismatch) => {
    setRefusal(null);
    setOpen((current) =>
      current?.id === mismatch.id ? null : { id: mismatch.id, resolving: false },
    );
  }, []);

  const settle = (mismatch: ReconciliationMismatch, outcome: MismatchResolveOutcome) => {
    if (outcome.ok) {
      setOpen({ id: mismatch.id, resolving: false });
      setRefusal(null);
    } else {
      setRefusal({ id: mismatch.id, message: outcome.message });
    }
  };
  const expansion = useMemo(
    () => ({
      openId,
      toggle,
      detailsIdOf: (mismatch: ReconciliationMismatch) => `${detailsPrefix}-${mismatch.id}`,
    }),
    [openId, toggle, detailsPrefix],
  );

  const table = useServerTable({
    columns: mismatchColumns,
    data: pageRows,
    rowCount: rows.length,
    getRowId: rowId,
    state: { pagination },
    onPaginationChange,
  });

  return (
    <div className="flex flex-col gap-4">
      <RunHeader run={run} updatedAt={updatedAt} failed={failed} error={error} />
      <RunStateNotice run={run} />

      <div className="grid gap-4 xl:grid-cols-[15rem_minmax(0,1fr)] xl:items-start xl:gap-6">
        <CategoryRail run={run} search={search} />

        <div className="flex min-w-0 flex-col gap-3">
          <div className="rounded-lg border">
            <ExpansionContext value={expansion}>
              <ServerTable
                table={table}
                label="Несовпадения сверки"
                loading={false}
                pending={false}
                onRowClick={toggle}
                renderDetails={(mismatch) =>
                  mismatch.id === openId ? (
                    <MismatchDetails
                      id={`${detailsPrefix}-${mismatch.id}`}
                      mismatch={mismatch}
                      resolving={open?.resolving === true}
                      pending={resolve.isPending}
                      refusal={refusal?.id === mismatch.id ? refusal.message : null}
                      onStartResolve={() => {
                        setRefusal(null);
                        setOpen({ id: mismatch.id, resolving: true });
                      }}
                      onResolve={(comment) =>
                        resolve.mutate(
                          { mismatch, comment },
                          { onSuccess: (outcome) => settle(mismatch, outcome) },
                        )
                      }
                      onCancel={() => setOpen({ id: mismatch.id, resolving: false })}
                    />
                  ) : null
                }
                empty={
                  <Empty>
                    <EmptyHeader>
                      <EmptyMedia variant="icon">
                        <CircleCheckIcon />
                      </EmptyMedia>
                      <EmptyTitle>
                        {run.state === 'completed' ? 'Несовпадений нет' : 'Несовпадений не найдено'}
                      </EmptyTitle>
                    </EmptyHeader>
                  </Empty>
                }
              />
            </ExpansionContext>
          </div>
          {rows.length > 0 && <ServerTablePagination table={table} total={rows.length} />}
        </div>
      </div>
    </div>
  );
}

/** Расхождение записи очереди из адреса, раскрытое при открытии страницы. */
function openedFrom(run: ReconciliationRun, search: RunSearch): OpenRow | null {
  if (search.record === null) return null;
  const target = run.mismatches.find((mismatch) => mismatch.record?.id === search.record);
  return target === undefined ? null : { id: target.id, resolving: false };
}

/** Период запуска днями: конец периода не входит в него, последний день — накануне. */
function periodOf(run: ReconciliationRun): string {
  return formatPeriod({ from: new Date(run.from), to: new Date(Date.parse(run.to) - 1) });
}

function RunHeader({
  run,
  updatedAt,
  failed,
  error,
}: {
  run: ReconciliationRun;
  updatedAt: number;
  failed: boolean;
  error: unknown;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-xl font-semibold">Сверка за {periodOf(run)}</h1>
        <Badge variant={STATE_VARIANTS[run.state]}>{run.stateLabel}</Badge>
        <Freshness updatedAt={updatedAt} failed={failed} error={error} />
        <Link
          to={routes.operator.reconciliation}
          className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'sm:ml-auto')}
        >
          <PlayIcon data-icon="inline-start" />
          Новая сверка
        </Link>
      </div>
      <p className="text-sm text-muted-foreground">
        Запустил {run.startedBy.name} <Moment at={run.startedAt} />
        {run.finishedAt !== null && (
          <>
            , закончена <Moment at={run.finishedAt} />
          </>
        )}
      </p>
    </div>
  );
}

/** Сверка ещё идёт, не завершена или прервана: что это значит для итогов. */
function RunStateNotice({ run }: { run: ReconciliationRun }) {
  switch (run.state) {
    case 'completed':
      return null;
    case 'running':
      return (
        <Alert>
          <Spinner />
          <AlertTitle>Сверка идёт: итоги появятся, когда она закончится</AlertTitle>
        </Alert>
      );
    case 'failed':
      return (
        <Alert variant="destructive">
          <CircleAlertIcon />
          <AlertTitle>Сверка не завершена</AlertTitle>
          {run.error !== null && <AlertDescription>{run.error}</AlertDescription>}
        </Alert>
      );
    case 'interrupted':
      return (
        <Alert variant="warning">
          <TriangleAlertIcon />
          <AlertTitle>
            Сверка прервана: она не закончилась за {RECONCILIATION_INTERRUPTED_AFTER_MINUTES} минут
          </AlertTitle>
          <AlertDescription>
            Найденное до остановки — ниже. Чтобы получить итоги, запустите сверку снова.
          </AlertDescription>
        </Alert>
      );
  }
}

function RunNotFound() {
  return (
    <div className="flex flex-col items-start gap-3">
      <h1 className="text-xl font-semibold">Запуск сверки не найден</h1>
      <Link
        to={routes.operator.reconciliation}
        className={cn(buttonVariants({ variant: 'outline' }))}
      >
        К сверке
      </Link>
    </div>
  );
}

function RunSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy>
      <Skeleton className="h-7 w-72" />
      <div className="grid gap-4 xl:grid-cols-[15rem_minmax(0,1fr)] xl:gap-6">
        <Skeleton className="h-48" />
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}
