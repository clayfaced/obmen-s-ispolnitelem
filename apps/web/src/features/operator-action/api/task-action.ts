import {
  type ConsiderDoneRequest,
  type JournalEntry,
  type OperatorAction,
  type OperatorTaskActionRequest,
  type OperatorTaskCard,
  operatorTaskCardSchema,
  type QueryStateResult,
  queryStateResultSchema,
  taskChangedDetailsSchema,
} from '@obmen/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import {
  ApiError,
  apiRequest,
  operatorCountersQuery,
  operatorQueueQuery,
  operatorTaskCardQuery,
} from '@/shared/api';
import { ACTION_DONE_TEXT } from '../model/action-done';

/**
 * Маршрут каждого действия над заданием: `POST /api/operator/tasks/{number}/<маршрут>`.
 * «Отметить разобранным» — действие над записью очереди, его маршрут — в `useResolveRecord`.
 * Текст итога — в `ACTION_DONE_TEXT`; итог «Запросить состояние» присылает сервер.
 */
const TASK_ACTION_ROUTES = {
  retry_now: 'retry-now',
  query_state: 'query-state',
  consider_done: 'consider-done',
  resume: 'resume',
} as const satisfies Record<Exclude<OperatorAction, 'resolve'>, string>;

/** Действие над заданием (кроме разбора записи очереди): у каждого свой маршрут. */
export type RoutedTaskAction = keyof typeof TASK_ACTION_ROUTES;

/**
 * Тело действия: версия карточки, которую видел оператор, когда решал (ADR-0013);
 * у «Считать выполненным» — ещё причина.
 */
export type TaskActionBody<Action extends RoutedTaskAction> = Action extends 'consider_done'
  ? ConsiderDoneRequest
  : OperatorTaskActionRequest;

export type TaskActionRequest = {
  [Action in RoutedTaskAction]: { number: number; action: Action; body: TaskActionBody<Action> };
}[RoutedTaskAction];

/** Действие выполнено: новая карточка и что сказать оператору одной строкой. */
export interface TaskActionDone {
  card: OperatorTaskCard;
  text: string;
  /**
   * `false` — действие выполнено, но исполнитель не ответил на запрос состояния: итог —
   * предупреждение, а не «сделано».
   */
  ok: boolean;
}

/** Исходы запроса состояния, при которых ответа исполнителя нет. */
const UNANSWERED: ReadonlySet<QueryStateResult['query']['outcome']> = new Set([
  'temporary_failure',
  'unparsed',
]);

/** Итог действия оператора для интерфейса. */
export type TaskActionResult =
  | ({ kind: 'done' } & TaskActionDone)
  /** `409 task_changed`: действие не выполнено, свежая карточка уже в кэше. */
  | {
      kind: 'changed';
      message: string;
      changes: Extract<JournalEntry, { type: 'action' }>[];
      /** Свежая карточка из ответа — та, что уже в кэше. */
      card: OperatorTaskCard;
    }
  /** Действие недопустимо (`422`) или запрос не прошёл: текст для оператора. */
  | { kind: 'refused'; message: string };

/**
 * Действие оператора над заданием — общий порядок интерфейса для карточки и строки очереди:
 * запрос с версией карточки, затем кэш по итогу ({@link useSettleTaskAction}).
 */
export function useTaskAction(): (request: TaskActionRequest) => Promise<TaskActionResult> {
  const settle = useSettleTaskAction();
  const { mutateAsync } = useMutation({
    mutationFn: async ({ number, action, body }: TaskActionRequest): Promise<TaskActionDone> => {
      const path = `/api/operator/tasks/${number}/${TASK_ACTION_ROUTES[action]}`;
      // «Запросить состояние» отвечает карточкой и итогом запроса: что ответил исполнитель.
      if (action === 'query_state') {
        const { card, query } = await apiRequest(path, {
          method: 'POST',
          body,
          schema: queryStateResultSchema,
        });
        return { card, text: query.text, ok: !UNANSWERED.has(query.outcome) };
      }
      const card = await apiRequest(path, { method: 'POST', body, schema: operatorTaskCardSchema });
      return { card, text: ACTION_DONE_TEXT[action](card), ok: true };
    },
  });

  return useCallback(
    (request) => settle(request.number, mutateAsync(request)),
    [mutateAsync, settle],
  );
}

/** Что сказать оператору, если действие не выполнено: текст отказа API или общий. */
export function refusalMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Что-то пошло не так';
}

/** Очередь и счётчики навигации перечитываются: действие могло убрать строку из очереди. */
export function useRefreshOperatorQueue(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: operatorQueueQuery.queryKey });
    void queryClient.invalidateQueries({ queryKey: operatorCountersQuery.queryKey });
  }, [queryClient]);
}

/**
 * Итог действия над заданием `number` по его запросу, который даёт новую карточку и строку
 * итога, — общий для всех действий оператора, в том числе «Отметить разобранным» запись очереди:
 *
 * - Выполнено — новая карточка из ответа в кэш, очередь и счётчики перечитываются сразу.
 * - `409 task_changed` — в кэш свежая карточка из ответа, очередь перечитывается; итог несёт,
 *   что изменилось.
 * - Отказ или сбой — карточка и очередь перечитываются: отказ значит, что они устарели.
 *
 * Ошибки сессии (`401`, `403`) обрабатывает клиент запросов, как у любой мутации.
 */
export function useSettleTaskAction(): (
  number: number,
  request: Promise<TaskActionDone>,
) => Promise<TaskActionResult> {
  const queryClient = useQueryClient();
  const refreshQueue = useRefreshOperatorQueue();

  return useCallback(
    async (number, request) => {
      const cardKey = operatorTaskCardQuery(number).queryKey;
      try {
        const done = await request;
        queryClient.setQueryData(cardKey, done.card);
        refreshQueue();
        return { kind: 'done', ...done };
      } catch (error) {
        refreshQueue();
        const changed =
          error instanceof ApiError && error.code === 'task_changed'
            ? taskChangedDetailsSchema.safeParse(error.details)
            : null;
        if (changed?.success === true) {
          queryClient.setQueryData(cardKey, changed.data.card);
          return {
            kind: 'changed',
            message: (error as ApiError).message,
            changes: changed.data.changes,
            card: changed.data.card,
          };
        }
        void queryClient.invalidateQueries({ queryKey: cardKey });
        return { kind: 'refused', message: refusalMessage(error) };
      }
    },
    [queryClient, refreshQueue],
  );
}
