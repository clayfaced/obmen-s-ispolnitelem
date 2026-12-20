import type { OperatorAction } from '@obmen/contracts';
import type { ActionHandler } from '@/entities/operator-action';

/** Действие прямо в строке очереди (решение этапа 6): только у причин, которые уходят сами. */
export type QuickAction = Extract<OperatorAction, 'retry_now' | 'query_state'>;

/** Ручки быстрых действий: аргумент — номер задания строки. */
export type QuickActionHandlers = Partial<Record<QuickAction, ActionHandler<[taskNumber: number]>>>;

/**
 * Быстрые действия, которые интерфейс умеет выполнять. Кнопка в строке рисуется только у действия
 * с ручкой; доступность и причину недоступности строка берёт из `quickAction` элемента очереди.
 */
export function useQuickActionHandlers(): QuickActionHandlers {
  return {};
}
