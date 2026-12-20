import { type OperatorTaskListItem, TECH_STATE_LABELS, TECH_STATES } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { SquareCheckIcon, SquareIcon } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';
import { TaskStatusFilter } from '@/entities/task';
import { operatorTaskPath } from '@/shared/config/routes';
import { backToState } from '@/shared/lib/back-to';
import { useListSearch } from '@/shared/lib/list-search';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button } from '@/shared/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/shared/ui/empty';
import { MultiSelectFilter } from '@/shared/ui/multi-select-filter';
import { PeriodPicker } from '@/shared/ui/period-picker';
import { SearchInput } from '@/shared/ui/search-input';
import { StaleDataNotice } from '@/shared/ui/stale-data-notice';
import {
  ServerTable,
  ServerTablePagination,
  useServerTable,
  useServerTablePaging,
} from '@/shared/ui/server-table';
import { Toggle } from '@/shared/ui/toggle';
import { operatorTasksQuery } from '../api/operator-tasks';
import {
  hasFilters,
  NO_FILTERS,
  operatorTasksSearchCodec,
  toApiQuery,
} from '../model/operator-tasks-search';
import { InitiatorFilter } from './InitiatorFilter';
import { operatorTasksColumns } from './operator-tasks-columns';
import { BACK_LABEL, RowLinks } from './RowLinks';

const NO_ROWS: OperatorTaskListItem[] = [];

const rowId = (task: OperatorTaskListItem) => String(task.number);

const TECH_STATE_ITEMS = TECH_STATES.map((state) => ({
  value: state,
  label: TECH_STATE_LABELS[state],
}));

/**
 * «Все задания» оператора: любое задание из всех инициаторов. Страницы, сортировка и фильтры
 * выполняются на сервере; их состояние лежит в адресе страницы. Список опрашивается раз в 5 с.
 * По образцу очереди (вариант C): фильтры панелью над плотной таблицей (DESIGN.md, Layout),
 * щелчок по строке и Enter открывают карточку, у таблицы одна остановка Tab ({@link RowLinks}).
 */
export function OperatorTasksPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { search, update, setFilters, setText } = useListSearch(operatorTasksSearchCodec);
  const apiQuery = toApiQuery(search);
  const tasks = useQuery({ ...operatorTasksQuery(apiQuery ?? ''), enabled: apiQuery !== null });

  const total = tasks.data?.total;
  const table = useServerTable({
    columns: operatorTasksColumns,
    data: tasks.data?.items ?? NO_ROWS,
    rowCount: total ?? 0,
    getRowId: rowId,
    ...useServerTablePaging(search, update, total),
  });
  const rowIds = table.getRowModel().rows.map((row) => row.id);

  const filtered = hasFilters(search);
  const resetButton = (
    <Button variant="secondary" onClick={() => setFilters(NO_FILTERS)}>
      Сбросить фильтры
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="type-page-title font-semibold">Все задания</h1>
        {apiQuery !== null && tasks.isRefetchError && (
          <StaleDataNotice error={tasks.error} updatedAt={tasks.dataUpdatedAt} />
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Фильтры">
        <SearchInput
          className="w-72"
          placeholder="Номер или ключ операции"
          value={search.numberOrKey}
          onValueChange={(numberOrKey) => setText('numberOrKey', numberOrKey)}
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
        {/* Включённый фильтр — не только фоном: галочка и рамка, как у инициатора (F36). */}
        <Toggle
          variant="outline"
          pressed={search.closedByOperator}
          onPressedChange={(closedByOperator) => setFilters({ closedByOperator })}
          className="bg-card aria-pressed:border-foreground/50"
        >
          {search.closedByOperator ? (
            <SquareCheckIcon data-icon="inline-start" aria-hidden />
          ) : (
            <SquareIcon data-icon="inline-start" aria-hidden />
          )}
          Закрыто оператором
        </Toggle>
        {filtered && (
          <Button variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
            Сбросить фильтры
          </Button>
        )}
      </div>

      {apiQuery === null ? (
        <Empty className="border bg-card">
          <EmptyHeader>
            <EmptyTitle>Не номер и не ключ операции</EmptyTitle>
            <EmptyDescription>
              Введите номер задания, например 1024, или ключ операции целиком.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : tasks.isLoadingError ? (
        <ApiErrorAlert error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : (
        <>
          <RowLinks rowIds={rowIds}>
            <ServerTable
              table={table}
              label="Все задания"
              loading={tasks.isPending}
              pending={tasks.isPlaceholderData}
              onRowClick={(task) =>
                void navigate(operatorTaskPath(task.number), {
                  state: backToState(location, BACK_LABEL),
                })
              }
              empty={
                <Empty>
                  <EmptyHeader>
                    <EmptyTitle>{filtered ? 'Ничего не найдено' : 'Заданий пока нет'}</EmptyTitle>
                  </EmptyHeader>
                  {filtered && <EmptyContent>{resetButton}</EmptyContent>}
                </Empty>
              }
            />
          </RowLinks>
          {total !== undefined && total > 0 && (
            <ServerTablePagination table={table} total={total} />
          )}
        </>
      )}
    </div>
  );
}
