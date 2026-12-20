import type { OperatorAction, TechState } from '@obmen/contracts';
import type { ActionHandler } from '@/entities/operator-action';

/** Действия над заданием из колонки «Действия»; «Отметить разобранным» — у записи очереди. */
export type TaskAction = Exclude<OperatorAction, 'resolve'>;

export interface CardActionHandlers {
  task: Partial<Record<TaskAction, ActionHandler>>;
  /** «Отметить разобранным» запись очереди с комментарием. */
  resolve?: ActionHandler<[recordId: string, comment: string]>;
}

/**
 * Действия карточки, которые интерфейс умеет выполнять. Кнопка рисуется только у действия
 * с ручкой; доступность и причину недоступности карточка берёт из `actions` ответа API.
 */
export function useCardActionHandlers(): CardActionHandlers {
  return { task: {} };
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
