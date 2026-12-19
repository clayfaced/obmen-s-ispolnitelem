import {
  formatSort,
  type OperatorTaskListItem,
  type OperatorTaskSortField,
  type PageSize,
  parseSort,
  TECH_STATE_LABELS,
  TECH_STATES,
} from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { functionalUpdate, type PaginationState, type SortingState } from '@tanstack/react-table';
import { useCallback, useEffect, useMemo } from 'react';
import { type NavigateOptions, useNavigate } from 'react-router';
import { TaskStatusFilter } from '@/entities/task';
import { operatorTaskPath } from '@/shared/config/routes';
import { useSearchState } from '@/shared/lib/use-search-state';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button } from '@/shared/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/shared/ui/empty';
import { MultiSelectFilter } from '@/shared/ui/multi-select-filter';
import { PeriodPicker } from '@/shared/ui/period-picker';
import { SearchInput } from '@/shared/ui/search-input';
import { ServerTable, ServerTablePagination, useServerTable } from '@/shared/ui/server-table';
import { Toggle } from '@/shared/ui/toggle';
import { operatorTasksQuery } from '../api/operator-tasks';
import {
  hasFilters,
  NO_FILTERS,
  type OperatorTasksFilters,
  operatorTasksSearchCodec,
  toApiQuery,
} from '../model/operator-tasks-search';
import { InitiatorFilter } from './InitiatorFilter';
import { operatorTasksColumns } from './operator-tasks-columns';

const NO_ROWS: OperatorTaskListItem[] = [];

const rowId = (task: OperatorTaskListItem) => String(task.number);

const TECH_STATE_ITEMS = TECH_STATES.map((state) => ({
  value: state,
  label: TECH_STATE_LABELS[state],
}));

/**
 * «Все задания» оператора: любое задание из всех инициаторов. Страницы, сортировка и фильтры
 * выполняются на сервере; их состояние лежит в адресе страницы. Список опрашивается раз в 5 с.
 */
export function OperatorTasksPage() {
  const navigate = useNavigate();
  const [search, update] = useSearchState(operatorTasksSearchCodec);
  const apiQuery = toApiQuery(search);
  const tasks = useQuery({ ...operatorTasksQuery(apiQuery ?? ''), enabled: apiQuery !== null });

  /** Изменение фильтра возвращает на первую страницу. */
  const setFilters = useCallback(
    (change: Partial<OperatorTasksFilters>, options?: NavigateOptions) =>
      update((current) => ({ ...current, ...change, page: 1 }), options),
    [update],
  );
  /** Ввод по буквам: история браузера не копит каждую строку. */
  const setText = useCallback(
    (field: 'find' | 'recipient', text: string) =>
      update(
        (current) => (current[field] === text ? current : { ...current, [field]: text, page: 1 }),
        {
          replace: true,
        },
      ),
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
    columns: operatorTasksColumns,
    data: tasks.data?.items ?? NO_ROWS,
    rowCount: tasks.data?.total ?? 0,
    getRowId: rowId,
    state: { sorting, pagination },
    onSortingChange: (updater) => {
      const [next] = functionalUpdate(updater, sorting);
      if (next === undefined) return;
      update({ sort: formatSort(next.id as OperatorTaskSortField, next.desc), page: 1 });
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
  const resetButton = (
    <Button variant="outline" onClick={() => setFilters(NO_FILTERS)}>
      Сбросить фильтры
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">Все задания</h1>

      <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Фильтры">
        <SearchInput
          className="w-72"
          placeholder="Номер или ключ операции"
          value={search.find}
          onValueChange={(find) => setText('find', find)}
        />
        <InitiatorFilter
          value={search.initiatorId}
          onValueChange={(initiatorId) => setFilters({ initiatorId })}
        />
        <SearchInput
          className="w-56"
          placeholder="Получатель"
          value={search.recipient}
          onValueChange={(recipient) => setText('recipient', recipient)}
        />
        <TaskStatusFilter
          value={search.status}
          onValueChange={(status) => setFilters({ status })}
        />
        <MultiSelectFilter
          items={TECH_STATE_ITEMS}
          value={search.techState}
          onValueChange={(techState) => setFilters({ techState })}
          label="Техническое состояние"
          allLabel="Все технические состояния"
          countLabel={(count) => `Технические состояния: ${count}`}
        />
        <PeriodPicker
          label="Создано"
          placeholder="Период создания"
          value={search.period}
          onValueChange={(period) => setFilters({ period })}
        />
        <Toggle
          variant="outline"
          pressed={search.closedByOperator}
          onPressedChange={(closedByOperator) => setFilters({ closedByOperator })}
        >
          Закрыто оператором
        </Toggle>
        {filtered && (
          <Button variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
            Сбросить фильтры
          </Button>
        )}
      </div>

      {apiQuery === null ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>Не номер и не ключ операции</EmptyTitle>
            <EmptyDescription>
              Введите номер задания, например 1024, или ключ операции целиком.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <>
          {tasks.isError && (
            <ApiErrorAlert
              error={tasks.error}
              action={
                <Button size="sm" variant="outline" onClick={() => void tasks.refetch()}>
                  Повторить
                </Button>
              }
            />
          )}
          {!(tasks.isError && tasks.data === undefined) && (
            <>
              <ServerTable
                table={table}
                label="Все задания"
                loading={tasks.isPending}
                pending={tasks.isPlaceholderData}
                onRowClick={(task) => void navigate(operatorTaskPath(task.number))}
                empty={
                  <Empty>
                    <EmptyHeader>
                      <EmptyTitle>{filtered ? 'Ничего не найдено' : 'Заданий пока нет'}</EmptyTitle>
                    </EmptyHeader>
                    {filtered && <EmptyContent>{resetButton}</EmptyContent>}
                  </Empty>
                }
              />
              {total !== undefined && total > 0 && (
                <ServerTablePagination table={table} total={total} />
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}
