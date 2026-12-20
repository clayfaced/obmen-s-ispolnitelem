import type { AuditEntry } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { ScrollTextIcon } from 'lucide-react';
import { useCallback, useId, useMemo, useState } from 'react';
import { POLL_INTERVAL_MS } from '@/shared/api';
import { useSearchState } from '@/shared/lib/use-search-state';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button } from '@/shared/ui/button';
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from '@/shared/ui/empty';
import { Freshness } from '@/shared/ui/freshness';
import {
  ServerTable,
  ServerTablePagination,
  useServerTable,
  useServerTablePages,
} from '@/shared/ui/server-table';
import { actionJournalQuery } from '../api/action-journal';
import {
  hasFilters,
  type JournalFilters as Filters,
  journalSearchCodec,
  NO_FILTERS,
  toApiQuery,
} from '../model/journal-search';
import { EntryDetails } from './EntryDetails';
import { JournalFilters } from './JournalFilters';
import { ExpansionContext, journalColumns } from './journal-columns';

const NO_ROWS: AuditEntry[] = [];

const rowId = (entry: AuditEntry) => entry.id;

/**
 * «Журнал действий» (ADR-0014) по варианту C этапа 6: все записи по всем объектам, только для
 * чтения, новые первыми. Фильтры — колонкой слева: автор (с «Системой»), вид действия, период;
 * они и страница — в адресе. Щелчок по строке или Enter на времени раскрывает запись целиком.
 * Пока запись раскрыта, журнал не опрашивается: новые записи сверху не сдвигают её со страницы.
 */
export function ActionJournalPage() {
  const [search, update] = useSearchState(journalSearchCodec);
  const apiQuery = toApiQuery(search);
  // Раскрытая запись — на той странице журнала, где её раскрыли: другие фильтры, страница
  // или «назад» сворачивают её, и опрос продолжается.
  const [open, setOpen] = useState<{ id: string; apiQuery: string } | null>(null);
  const openId = open?.apiQuery === apiQuery ? open.id : null;
  const detailsPrefix = useId();

  const journal = useQuery({
    ...actionJournalQuery(apiQuery),
    refetchInterval: openId === null ? POLL_INTERVAL_MS : false,
  });

  const setFilters = useCallback(
    (change: Partial<Filters>) => update((current) => ({ ...current, ...change, page: 1 })),
    [update],
  );

  const toggle = useCallback(
    (entry: AuditEntry) => setOpen(entry.id === openId ? null : { id: entry.id, apiQuery }),
    [openId, apiQuery, setOpen],
  );
  const expansion = useMemo(
    () => ({
      openId,
      toggle,
      detailsIdOf: (entry: AuditEntry) => `${detailsPrefix}-${entry.id}`,
    }),
    [openId, toggle, detailsPrefix],
  );

  const total = journal.data?.total;
  const table = useServerTable({
    columns: journalColumns,
    data: journal.data?.items ?? NO_ROWS,
    rowCount: total ?? 0,
    getRowId: rowId,
    ...useServerTablePages(search, update, total),
  });

  const filtered = hasFilters(search);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-xl font-semibold">Журнал действий</h1>
        <Freshness
          updatedAt={journal.dataUpdatedAt}
          failed={journal.isRefetchError}
          error={journal.error}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-[15rem_minmax(0,1fr)] xl:items-start xl:gap-6">
        <JournalFilters filters={search} onChange={setFilters} />

        <div className="flex min-w-0 flex-col gap-3">
          {journal.isLoadingError ? (
            <ApiErrorAlert error={journal.error} onRetry={() => void journal.refetch()} />
          ) : (
            <>
              <div className="rounded-lg border">
                <ExpansionContext value={expansion}>
                  <ServerTable
                    table={table}
                    label="Журнал действий"
                    loading={journal.isPending}
                    pending={journal.isPlaceholderData}
                    onRowClick={toggle}
                    renderDetails={(entry) =>
                      entry.id === openId ? (
                        <EntryDetails id={`${detailsPrefix}-${entry.id}`} entry={entry} />
                      ) : null
                    }
                    empty={
                      <Empty>
                        <EmptyHeader>
                          <EmptyMedia variant="icon">
                            <ScrollTextIcon />
                          </EmptyMedia>
                          <EmptyTitle>
                            {filtered ? 'Ничего не найдено' : 'Записей пока нет'}
                          </EmptyTitle>
                        </EmptyHeader>
                        {filtered && (
                          <EmptyContent>
                            <Button variant="outline" onClick={() => setFilters(NO_FILTERS)}>
                              Сбросить фильтры
                            </Button>
                          </EmptyContent>
                        )}
                      </Empty>
                    }
                  />
                </ExpansionContext>
              </div>
              {total !== undefined && total > 0 && (
                <ServerTablePagination table={table} total={total} />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
