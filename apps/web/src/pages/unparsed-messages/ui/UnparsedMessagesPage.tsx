import type { UnparsedMessage, UnparsedMessageList, UnparsedMessageState } from '@obmen/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlertIcon, CircleCheckIcon, MailCheckIcon } from 'lucide-react';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ApiError, operatorCountersQuery, pollingUnless } from '@/shared/api';
import { routes } from '@/shared/config/routes';
import { formatEventTime } from '@/shared/lib/format';
import { useSearchState } from '@/shared/lib/use-search-state';
import { RailLayout } from '@/shared/ui/category-rail';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle } from '@/shared/ui/empty';
import { Freshness } from '@/shared/ui/freshness';
import { useRowExpansion } from '@/shared/ui/row-expansion';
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
import {
  searchWithState,
  toApiQuery,
  unparsedMessagesSearchCodec,
} from '../model/unparsed-messages-search';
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
  // Сообщение, к которому пишут комментарий: форма открыта в его раскрытой строке.
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Итог разбора: после него строка сворачивается, а в «Не разобраны» и вовсе уходит, — фокус
  // с исчезнувшей кнопки формы переходит на итог, диктор его прочтёт.
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const announce = (next: Notice) => {
    setNotice(next);
    noticeRef.current?.focus();
  };
  const queryClient = useQueryClient();

  const counters = useQuery(operatorCountersQuery);
  const messages = useQuery({
    ...unparsedMessagesQuery(toApiQuery(search)),
    // Форма есть, пока её сообщение на экране и не разобрано.
    ...pollingUnless<UnparsedMessageList>(
      (list) =>
        list?.items.some((message) => message.id === resolvingId && message.resolution === null) ===
        true,
    ),
  });

  const resolve = useMutation({
    mutationFn: ({ id, comment }: { id: string; comment: string }) =>
      resolveUnparsedMessage(id, comment),
    onSuccess: (message) => {
      closeRow();
      announce({ kind: 'resolved', message });
    },
    onError: (error) => {
      // Уже разобрал другой оператор: показать, кто, и перечитать список.
      if (error instanceof ApiError && error.code === 'action_unavailable') {
        closeRow();
        announce({ kind: 'refused', text: error.message });
      }
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: UNPARSED_MESSAGES_KEY }),
        queryClient.invalidateQueries({ queryKey: operatorCountersQuery.queryKey }),
      ]),
  });
  const resetResolve = resolve.reset;
  const expansion = useRowExpansion({
    // Переход к одному сообщению из журнала обмена: оно сразу раскрыто.
    initialId: search.message,
    onToggle: useCallback(() => {
      resetResolve();
      setResolvingId(null);
    }, [resetResolve]),
  });
  const closeRow = () => {
    expansion.collapse();
    setResolvingId(null);
  };

  const columns = useMemo(() => unparsedMessagesColumns(search.state), [search.state]);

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
        <h1 className="type-page-title font-semibold">Неразобранные сообщения</h1>
        <Freshness
          updatedAt={messages.dataUpdatedAt}
          failed={messages.isRefetchError}
          error={messages.error}
        />
        <p
          ref={noticeRef}
          role="status"
          tabIndex={-1}
          className="flex items-center gap-1.5 text-sm outline-none sm:ml-auto"
        >
          {notice !== null && <NoticeText notice={notice} />}
        </p>
      </div>

      <RailLayout>
        <StateRail search={search} unresolved={counters.data?.unparsedMessages} />

        <div className="flex min-w-0 flex-col gap-3">
          {search.message !== null && (
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="text-muted-foreground">Одно сообщение — из журнала обмена</span>
              <Link
                to={routes.operator.unparsedMessages + searchWithState(search, search.state)}
                className="text-primary underline underline-offset-4"
              >
                Показать все
              </Link>
            </p>
          )}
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
                  expansion={expansion}
                  renderDetails={(message) => (
                    <MessageDetails
                      message={message}
                      resolving={resolvingId === message.id}
                      pending={resolve.isPending}
                      error={failedFor(message)}
                      onStartResolve={() => setResolvingId(message.id)}
                      onResolve={(comment) => resolve.mutate({ id: message.id, comment })}
                      onCancel={() => {
                        resetResolve();
                        setResolvingId(null);
                      }}
                    />
                  )}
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
      </RailLayout>
    </div>
  );
}

function NoticeText({ notice }: { notice: Notice }) {
  if (notice.kind === 'refused') {
    return (
      <>
        <CircleAlertIcon className="size-4 shrink-0 text-destructive" aria-hidden />
        <span className="text-destructive-ink">{notice.text}</span>
      </>
    );
  }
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
