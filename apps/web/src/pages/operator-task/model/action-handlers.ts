import type {
  OpenQueueRecord,
  OperatorAction,
  OperatorTaskCard,
  TechState,
} from '@obmen/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type ActionHandler,
  type RoutedTaskAction,
  type TaskActionResult,
  useResolveRecord,
  useTaskAction,
} from '@/entities/operator-action';

/** Действия над заданием из колонки «Действия»; «Отметить разобранным» — у записи очереди. */
export type TaskAction = Exclude<OperatorAction, 'resolve'>;

/**
 * Итог последнего действия карточки: что сделано или почему не выполнено. У «сделано» `ok: false`
 * — действие выполнено, но исполнитель не ответил на запрос состояния.
 */
export type CardActionOutcome =
  { kind: 'done'; text: string; ok: boolean } | Exclude<TaskActionResult, { kind: 'done' }>;

export interface CardActionHandlers {
  task: Partial<Record<TaskAction, ActionHandler>>;
  /** «Отметить разобранным» запись очереди с комментарием. */
  resolve: ActionHandler<[recordId: string, comment: string]>;
  /** Итог последнего действия; `null` — показывать нечего. */
  outcome: CardActionOutcome | null;
  dismissOutcome: () => void;
}

export interface CardActionOptions {
  /**
   * Разбор записи завершён. `card` — карточка из ответа: новая, если запись разобрана, или
   * свежая при «Задание изменилось»; `null` — отказ или сбой, карточка перечитывается.
   */
  onResolveSettled?: (record: OpenQueueRecord, card: OperatorTaskCard | null) => void;
}

/** Сколько видна строка «сделано»: отказ и «Задание изменилось» остаются, пока их не закроют. */
const DONE_VISIBLE_MS = 6_000;

/**
 * Действия карточки, которые интерфейс умеет выполнять. Кнопка рисуется только у действия
 * с ручкой; доступность и причину недоступности карточка берёт из `actions` ответа API.
 * Действие отправляет версию карточки, которую видит оператор (ADR-0013). Пока одно действие
 * идёт, другие не запускаются.
 */
export function useCardActionHandlers(
  task: OperatorTaskCard,
  { onResolveSettled }: CardActionOptions = {},
): CardActionHandlers {
  const perform = useTaskAction();
  const resolveRecord = useResolveRecord();
  const [pending, setPending] = useState<OperatorAction | null>(null);
  const [outcome, setOutcome] = useState<CardActionOutcome | null>(null);
  const running = useRef(false);

  // Строка «сделано» уходит сама; отказ остаётся, пока оператор его не закроет.
  useEffect(() => {
    if (outcome?.kind !== 'done') return;
    const timer = setTimeout(() => setOutcome(null), DONE_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [outcome]);

  /** Запускает действие, если другое не идёт; итог — под кнопками. */
  const launch = useCallback(
    (
      action: OperatorAction,
      request: () => Promise<TaskActionResult>,
      onSettled?: (result: TaskActionResult) => void,
    ) => {
      if (running.current) return;
      running.current = true;
      setPending(action);
      setOutcome(null);
      void request().then((result) => {
        running.current = false;
        setPending(null);
        setOutcome(
          result.kind === 'done' ? { kind: 'done', text: result.text, ok: result.ok } : result,
        );
        onSettled?.(result);
      });
    },
    [],
  );

  const handler = (action: RoutedTaskAction & TaskAction): ActionHandler => ({
    pending: pending === action,
    run: () =>
      launch(action, () =>
        perform({ number: task.number, action, body: { version: task.version } }),
      ),
  });

  const resolve: ActionHandler<[recordId: string, comment: string]> = {
    pending: pending === 'resolve',
    run: (recordId, comment) => {
      const record = task.queueRecords.find((candidate) => candidate.id === recordId);
      if (record === undefined) return;
      launch(
        'resolve',
        () =>
          resolveRecord({
            number: task.number,
            recordId,
            body: { version: task.version, comment },
          }),
        (result) => onResolveSettled?.(record, result.kind === 'refused' ? null : result.card),
      );
    },
  };

  return {
    task: {
      retry_now: handler('retry_now'),
      query_state: handler('query_state'),
    },
    resolve,
    outcome,
    dismissOutcome: () => setOutcome(null),
  };
}

/**
 * Главное действие по техническому состоянию — то, что обычно двигает задание дальше (F25):
 * ручной повтор у задания, которое не доставлено, запрос состояния у задания, которое ждёт итога.
 * У задания с итогом главного действия нет.
 */
export function primaryActionOf(techState: TechState): TaskAction | null {
  switch (techState) {
    case 'awaiting_attempt':
    case 'stopped_format_error':
      return 'retry_now';
    case 'awaiting_result':
    case 'closed_with_receipt':
    case 'closed_without_receipt':
      return 'query_state';
    case 'result_received':
    case 'rejection_received':
      return null;
  }
}
