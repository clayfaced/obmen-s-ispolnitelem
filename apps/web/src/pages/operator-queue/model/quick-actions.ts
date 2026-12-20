import type { OperatorAction, QueueTask } from '@obmen/contracts';
import { useEffect, useRef, useState } from 'react';
import {
  ACTION_DONE_TEXT,
  type RoutedTaskAction,
  type TaskActionResult,
  useTaskAction,
} from '@/entities/operator-action';
import { formatTaskNumber } from '@/shared/lib/format';

/** Действие прямо в строке очереди (решение этапа 6): только у причин, которые уходят сами. */
export type QuickAction = Extract<OperatorAction, 'retry_now' | 'query_state'>;

/** Быстрые действия, у которых в интерфейсе есть маршрут: только у них кнопка рисуется. */
const ROUTED: ReadonlyArray<QuickAction & RoutedTaskAction> = ['retry_now'];

/** Что с быстрым действием по заданию строки: запрос идёт или итог на несколько секунд (F8). */
export type QuickActionState =
  { phase: 'pending' } | { phase: 'outcome'; ok: boolean; text: string };

export interface QuickActions {
  /** Запуск действия по заданию строки: версию карточки берёт из строки (ADR-0013). */
  run: Partial<Record<QuickAction, (task: QueueTask) => void>>;
  stateOf: (taskNumber: number) => QuickActionState | undefined;
  /** Последний итог для экранного диктора: «№ 1024: попытка уйдёт сразу». */
  announcement: string;
}

/** Сколько итог виден в строке: отказ дольше — его нужно успеть прочесть. */
const OUTCOME_MS = { ok: 6_000, refused: 10_000 } as const;

function rowOutcome(action: RoutedTaskAction, result: TaskActionResult) {
  switch (result.kind) {
    case 'done':
      return { ok: true, text: ACTION_DONE_TEXT[action](result.card) };
    case 'changed':
      return { ok: false, text: 'Задание изменилось — действие не выполнено' };
    case 'refused':
      return { ok: false, text: result.message };
  }
}

/**
 * Быстрые действия строк очереди. Действие отправляет версию карточки из строки: если задание
 * изменилось с тех пор, как оператор увидел строку, сервер отвергает действие. Итог — второй
 * строкой под кнопкой на несколько секунд, полный след — в журнале карточки (F8). Строки
 * действуют независимо: пока по одной идёт запрос, другие доступны.
 */
export function useQuickActions(): QuickActions {
  const perform = useTaskAction();
  const [states, setStates] = useState<ReadonlyMap<number, QuickActionState>>(new Map());
  const [announcement, setAnnouncement] = useState('');
  const pending = useRef(new Set<number>());
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  useEffect(() => {
    const scheduled = timers.current;
    return () => {
      for (const timer of scheduled.values()) clearTimeout(timer);
    };
  }, []);

  const setState = (taskNumber: number, state: QuickActionState | null) =>
    setStates((current) => {
      const next = new Map(current);
      if (state === null) next.delete(taskNumber);
      else next.set(taskNumber, state);
      return next;
    });

  const runner = (action: QuickAction & RoutedTaskAction) => (task: QueueTask) => {
    if (pending.current.has(task.number)) return;
    pending.current.add(task.number);
    clearTimeout(timers.current.get(task.number));
    setState(task.number, { phase: 'pending' });
    void perform({ number: task.number, action, body: { version: task.version } }).then(
      (result) => {
        pending.current.delete(task.number);
        const outcome = rowOutcome(action, result);
        setState(task.number, { phase: 'outcome', ...outcome });
        setAnnouncement(`${formatTaskNumber(task.number)}: ${outcome.text}`);
        timers.current.set(
          task.number,
          setTimeout(
            () => setState(task.number, null),
            outcome.ok ? OUTCOME_MS.ok : OUTCOME_MS.refused,
          ),
        );
      },
    );
  };

  return {
    run: Object.fromEntries(ROUTED.map((action) => [action, runner(action)])),
    stateOf: (taskNumber) => states.get(taskNumber),
    announcement,
  };
}
