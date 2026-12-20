import type { UnparsedMessage, UnparsedMessageState } from '@obmen/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheckIcon, MailCheckIcon } from 'lucide-react';
import { useCallback, useId, useMemo, useState } from 'react';
import { ApiError, operatorCountersQuery, POLL_INTERVAL_MS } from '@/shared/api';
import { formatEventTime } from '@/shared/lib/format';
import { useSearchState } from '@/shared/lib/use-search-state';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/shared/ui/empty';
import { Freshness } from '@/shared/ui/freshness';
import {
  ServerTable,
  ServerTablePagination,
  useServerTable,
  useServerTablePages,
} from '@/shared/ui/server-table';
import {
  resolveUnparsedMessage,
  UNPARSED_MESSAGES_KEY,
  unparsedMessagesQuery,
} from '../api/unparsed-messages';
import { toApiQuery, unparsedMessagesSearchCodec } from '../model/unparsed-messages-search';
import { MessageDetails } from './MessageDetails';
import { StateRail } from './StateRail';
import { unparsedMessagesColumns } from './unparsed-messages-columns';

const NO_ROWS: UnparsedMessage[] = [];

const rowId = (message: UnparsedMessage) => message.id;

const STATE_LABELS: Record<UnparsedMessageState, string> = {
  unresolved: 'Не разобраны',
  resolved: 'Разобраны',
  all: 'Все',
};

const EMPTY_TITLES: Record<UnparsedMessageState, string> = {
  unresolved: 'Всё разобрано',
  resolved: 'Разобранных пока нет',
  all: 'Сообщений нет',
};

/** Раскрытая строка и открыта ли в ней форма комментария. */
interface OpenRow {
  id: string;
  resolving: boolean;
}

/** Что сказать после разбора: живая область над таблицей. */
type Notice = { kind: 'resolved'; message: UnparsedMessage } | { kind: 'refused'; text: string };

/**
 * «Неразобранные сообщения» (ADR-0007, ADR-0014, ADR-0018) по варианту C этапа 6: фильтр
 * колонкой слева, плотная таблица, новые первыми. Щелчок по строке или Enter на времени
 * раскрывает текст целиком и разбор; там же «Отметить разобранным» с комментарием. Фильтр
 * и страница — в адресе. Пока пишется комментарий, список не опрашивается: строка не уйдёт
 * из-под рук, если появятся новые сообщения или её разберёт другой оператор.
 */
export function UnparsedMessagesPage() {
  const [search, update] = useSearchState(unparsedMessagesSearchCodec);
  const [open, setOpen] = useState<OpenRow | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const detailsPrefix = useId();
  const queryClient = useQueryClient();

  const counters = useQuery(operatorCountersQuery);
  const messages = useQuery({
    ...unparsedMessagesQuery(toApiQuery(search)),
    refetchInterval: open?.resolving === true ? false : POLL_INTERVAL_MS,
  });

  const resolve = useMutation({
    mutationFn: ({ id, comment }: { id: string; comment: string }) =>
      resolveUnparsedMessage(id, comment),
    onSuccess: (message) => {
      setOpen(null);
      setNotice({ kind: 'resolved', message });
    },
    onError: (error) => {
      // Уже разобрал другой оператор: показать, кто, и перечитать список.
      if (error instanceof ApiError && error.code === 'action_unavailable') {
        setOpen(null);
        setNotice({ kind: 'refused', text: error.message });
      }
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: UNPARSED_MESSAGES_KEY }),
        queryClient.invalidateQueries({ queryKey: operatorCountersQuery.queryKey }),
      ]),
  });
  const resetResolve = resolve.reset;

  const toggle = useCallback(
    (message: UnparsedMessage) => {
      resetResolve();
      setOpen((current) =>
        current?.id === message.id ? null : { id: message.id, resolving: false },
      );
    },
    [resetResolve],
  );

  const openId = open?.id ?? null;
  const showResolution = search.state !== 'unresolved';
  const columns = useMemo(
    () =>
      unparsedMessagesColumns({
        isExpanded: (message) => message.id === openId,
        onToggle: toggle,
        detailsIdOf: (message) => `${detailsPrefix}-${message.id}`,
        showResolution,
      }),
    [openId, toggle, detailsPrefix, showResolution],
  );

  const total = messages.data?.total;
  const table = useServerTable({
    columns,
    data: messages.data?.items ?? NO_ROWS,
    rowCount: total ?? 0,
    getRowId: rowId,
    ...useServerTablePages(search, update, total),
  });

  const failedFor = (message: UnparsedMessage) =>
    resolve.isError && resolve.variables.id === message.id ? resolve.error : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-xl font-semibold">Неразобранные сообщения</h1>
        <Freshness
          updatedAt={messages.dataUpdatedAt}
          failed={messages.isRefetchError}
          error={messages.error}
        />
        <p role="status" className="flex items-center gap-1.5 text-sm sm:ml-auto">
          {notice !== null && <NoticeText notice={notice} />}
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-[15rem_minmax(0,1fr)] xl:items-start xl:gap-6">
        <StateRail search={search} unresolved={counters.data?.unparsedMessages} />

        <div className="flex min-w-0 flex-col gap-3">
          {messages.isLoadingError ? (
            <ApiErrorAlert error={messages.error} onRetry={() => void messages.refetch()} />
          ) : (
            <>
              <div className="rounded-lg border">
                <ServerTable
                  table={table}
                  label={`Неразобранные сообщения: ${STATE_LABELS[search.state]}`}
                  loading={messages.isPending}
                  pending={messages.isPlaceholderData}
                  onRowClick={toggle}
                  renderDetails={(message) =>
                    message.id === openId ? (
                      <MessageDetails
                        id={`${detailsPrefix}-${message.id}`}
                        message={message}
                        resolving={open?.resolving === true}
                        pending={resolve.isPending}
                        error={failedFor(message)}
                        onStartResolve={() => setOpen({ id: message.id, resolving: true })}
                        onResolve={(comment) => resolve.mutate({ id: message.id, comment })}
                        onCancel={() => {
                          resetResolve();
                          setOpen({ id: message.id, resolving: false });
                        }}
                      />
                    ) : null
                  }
                  empty={
                    <Empty>
                      <EmptyHeader>
                        <EmptyMedia variant="icon">
                          <MailCheckIcon />
                        </EmptyMedia>
                        <EmptyTitle>{EMPTY_TITLES[search.state]}</EmptyTitle>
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
      </div>
    </div>
  );
}

function NoticeText({ notice }: { notice: Notice }) {
  if (notice.kind === 'refused') return <span className="text-destructive">{notice.text}</span>;
  return (
    <>
      <CircleCheckIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span>
        Отмечено разобранным: сообщение от{' '}
        <time dateTime={notice.message.receivedAt}>
          {formatEventTime(notice.message.receivedAt)}
        </time>
      </span>
    </>
  );
}
