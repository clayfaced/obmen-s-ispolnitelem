import {
  formatSort,
  type InitiatorTaskListItem,
  type InitiatorTaskSortField,
  type PageSize,
  parseSort,
} from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { functionalUpdate, type PaginationState, type SortingState } from '@tanstack/react-table';
import { useCallback, useEffect, useMemo } from 'react';
import { Link, type NavigateOptions, useNavigate } from 'react-router';
import { TaskStatusFilter } from '@/entities/task';
import { initiatorCountersQuery } from '@/shared/api';
import { initiatorTaskPath, routes } from '@/shared/config/routes';
import { useSearchState } from '@/shared/lib/use-search-state';
import { cn } from '@/shared/lib/utils';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Badge } from '@/shared/ui/badge';
import { Button, buttonVariants } from '@/shared/ui/button';
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '@/shared/ui/empty';
import { PeriodPicker } from '@/shared/ui/period-picker';
import { SearchInput } from '@/shared/ui/search-input';
import { StaleDataNotice } from '@/shared/ui/stale-data-notice';
import { ServerTable, ServerTablePagination, useServerTable } from '@/shared/ui/server-table';
import { Toggle } from '@/shared/ui/toggle';
import { myTasksQuery } from '../api/my-tasks';
import {
  hasFilters,
  type MyTasksFilters,
  myTasksSearchCodec,
  NO_FILTERS,
  toApiQuery,
} from '../model/my-tasks-search';
import { myTasksColumns } from './my-tasks-columns';

const NO_ROWS: InitiatorTaskListItem[] = [];

const rowId = (task: InitiatorTaskListItem) => String(task.number);

/**
 * «Мои задания» — стартовая страница инициатора. Страницы, сортировка и фильтры выполняются
 * на сервере; их состояние лежит в адресе страницы. Список и счётчик опрашиваются раз в 5 с.
 */
export function MyTasksPage() {
  const navigate = useNavigate();
  const [search, update] = useSearchState(myTasksSearchCodec);
  const tasks = useQuery(myTasksQuery(toApiQuery(search)));
  const counters = useQuery(initiatorCountersQuery);

  /** Изменение фильтра возвращает на первую страницу. */
  const setFilters = useCallback(
    (change: Partial<MyTasksFilters>, options?: NavigateOptions) =>
      update((current) => ({ ...current, ...change, page: 1 }), options),
    [update],
  );

  const sorting = useMemo<SortingState>(() => {
    const { field, desc } = parseSort(search.sort);
    return [{ id: field, desc }];
  }, [search.sort]);
  const pagination = useMemo<PaginationState>(
    () => ({ pageIndex: search.page - 1, pageSize: search.size }),
    [search.page, search.size],
  );

  const table = useServerTable({
    columns: myTasksColumns,
    data: tasks.data?.items ?? NO_ROWS,
    rowCount: tasks.data?.total ?? 0,
    getRowId: rowId,
    state: { sorting, pagination },
    onSortingChange: (updater) => {
      const [next] = functionalUpdate(updater, sorting);
      if (next === undefined) return;
      update({ sort: formatSort(next.id as InitiatorTaskSortField, next.desc), page: 1 });
    },
    onPaginationChange: (updater) => {
      const next = functionalUpdate(updater, pagination);
      update({ page: next.pageIndex + 1, size: next.pageSize as PageSize });
    },
  });

  // Строк стало меньше, и страницы из адреса больше нет: перейти на последнюю.
  const total = tasks.data?.total;
  useEffect(() => {
    if (total === undefined || total === 0) return;
    const lastPage = Math.ceil(total / search.size);
    if (search.page > lastPage) update({ page: lastPage }, { replace: true });
  }, [total, search.page, search.size, update]);

  const filtered = hasFilters(search);
  const needsActionCount = counters.data?.needsAction;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="text-xl font-semibold">Мои задания</h1>
        {tasks.isRefetchError && (
          <StaleDataNotice error={tasks.error} updatedAt={tasks.dataUpdatedAt} />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Фильтры">
        <Toggle
          variant="outline"
          pressed={search.needsAction}
          onPressedChange={(pressed) => setFilters({ needsAction: pressed })}
        >
          Требуют моего действия
          {needsActionCount !== undefined && (
            <Badge
              variant={needsActionCount > 0 ? 'destructive' : 'secondary'}
              className="tabular-nums"
            >
              {needsActionCount}
            </Badge>
          )}
        </Toggle>
        <TaskStatusFilter
          value={search.status}
          onValueChange={(status) => setFilters({ status })}
        />
        <PeriodPicker
          label="Создано"
          placeholder="Период создания"
          value={search.period}
          onValueChange={(period) => setFilters({ period })}
        />
        <SearchInput
          className="w-72"
          placeholder="Номер или получатель"
          value={search.q}
          onValueChange={(q) =>
            update((current) => (current.q === q ? current : { ...current, q, page: 1 }), {
              replace: true,
            })
          }
        />
        {filtered && (
          <Button variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
            Сбросить фильтры
          </Button>
        )}
      </div>

      {tasks.isLoadingError ? (
        <ApiErrorAlert error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : (
        <>
          <ServerTable
            table={table}
            label="Мои задания"
            loading={tasks.isPending}
            pending={tasks.isPlaceholderData}
            onRowClick={(task) => void navigate(initiatorTaskPath(task.number))}
            empty={
              filtered ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>Ничего не найдено</EmptyTitle>
                  </EmptyHeader>
                  <EmptyContent>
                    <Button variant="outline" onClick={() => setFilters(NO_FILTERS)}>
                      Сбросить фильтры
                    </Button>
                  </EmptyContent>
                </Empty>
              ) : (
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>Заданий пока нет</EmptyTitle>
                  </EmptyHeader>
                  <EmptyContent>
                    <Link
                      to={routes.initiator.newTask}
                      className={cn(buttonVariants({ variant: 'outline' }))}
                    >
                      Новое задание
                    </Link>
                  </EmptyContent>
                </Empty>
              )
            }
          />
          {total !== undefined && total > 0 && (
            <ServerTablePagination table={table} total={total} />
          )}
        </>
      )}
    </div>
  );
}
