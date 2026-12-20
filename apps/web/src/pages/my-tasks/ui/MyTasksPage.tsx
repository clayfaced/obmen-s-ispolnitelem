import type { InitiatorTaskListItem } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { PlusIcon, SquareCheckIcon, SquareIcon } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { TaskStatusFilter } from '@/entities/task';
import { initiatorCountersQuery } from '@/shared/api';
import { initiatorTaskPath, routes } from '@/shared/config/routes';
import { useListSearch } from '@/shared/lib/list-search';
import { cn } from 'cn';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Badge } from '@/shared/ui/badge';
import { Button, buttonVariants } from '@/shared/ui/button';
import { Empty, EmptyContent, EmptyHeader, EmptyTitle } from '@/shared/ui/empty';
import { Freshness } from '@/shared/ui/freshness';
import { PeriodPicker } from '@/shared/ui/period-picker';
import { SearchInput } from '@/shared/ui/search-input';
import {
  ServerTable,
  ServerTablePagination,
  useServerTable,
  useServerTablePaging,
} from '@/shared/ui/server-table';
import { Toggle } from '@/shared/ui/toggle';
import { myTasksQuery } from '../api/my-tasks';
import { hasFilters, myTasksSearchCodec, NO_FILTERS, toApiQuery } from '../model/my-tasks-search';
import { myTasksColumns } from './my-tasks-columns';
import { NeedsActionPanel } from './NeedsActionPanel';

/** Список с одним фильтром «Требуют моего действия» — ссылка из блока над таблицей. */
const NEEDS_ACTION_HREF = `${routes.initiator.tasks}?needsAction=true`;

const NO_ROWS: InitiatorTaskListItem[] = [];

const rowId = (task: InitiatorTaskListItem) => String(task.number);

/**
 * «Мои задания» — стартовая страница инициатора (вариант A этапа 6): реестр с фильтрами
 * панелью и закреплённый над ним блок «Требуют моего действия». Страницы, сортировка и фильтры
 * выполняются на сервере; их состояние лежит в адресе страницы. Список, блок и счётчик
 * опрашиваются раз в 5 с.
 */
export function MyTasksPage() {
  const navigate = useNavigate();
  const { search, update, setFilters, setText } = useListSearch(myTasksSearchCodec);
  const tasks = useQuery(myTasksQuery(toApiQuery(search)));
  const counters = useQuery(initiatorCountersQuery);

  const total = tasks.data?.total;
  const table = useServerTable({
    columns: myTasksColumns,
    data: tasks.data?.items ?? NO_ROWS,
    rowCount: total ?? 0,
    getRowId: rowId,
    ...useServerTablePaging(search, update, total),
  });

  const filtered = hasFilters(search);
  const needsActionCount = counters.data?.needsAction;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h1 className="type-page-title font-semibold">Мои задания</h1>
        <Freshness
          updatedAt={tasks.dataUpdatedAt}
          failed={tasks.isRefetchError}
          error={tasks.error}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2" role="search" aria-label="Фильтры">
        {/* Фильтр стоит в ряду полей и белый, как они. Включённый отличается не только фоном:
            галочка и рамка (F36). Счётчик — красный, как в шапке; ноль не показывается. */}
        <Toggle
          variant="outline"
          pressed={search.needsAction}
          onPressedChange={(pressed) => setFilters({ needsAction: pressed })}
          className="bg-card aria-pressed:border-foreground/50"
        >
          {search.needsAction ? (
            <SquareCheckIcon data-icon="inline-start" aria-hidden />
          ) : (
            <SquareIcon data-icon="inline-start" aria-hidden />
          )}
          Требуют моего действия
          {needsActionCount !== undefined && needsActionCount > 0 && (
            <Badge variant="counter">{needsActionCount}</Badge>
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
          onValueChange={(q) => setText('q', q)}
        />
        {filtered && (
          <Button variant="ghost" onClick={() => setFilters(NO_FILTERS)}>
            Сбросить фильтры
          </Button>
        )}
      </div>

      {!search.needsAction && <NeedsActionPanel showAllHref={NEEDS_ACTION_HREF} />}

      {tasks.isLoadingError ? (
        <ApiErrorAlert error={tasks.error} onRetry={() => void tasks.refetch()} />
      ) : (
        <>
          <div className="rounded-lg border">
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
                      <Button variant="secondary" onClick={() => setFilters(NO_FILTERS)}>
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
                      <Link to={routes.initiator.newTask} className={cn(buttonVariants())}>
                        <PlusIcon data-icon="inline-start" aria-hidden />
                        Новое задание
                      </Link>
                    </EmptyContent>
                  </Empty>
                )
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
