import type { OperatorAction } from '@obmen/contracts';
import {
  CircleCheckIcon,
  type LucideIcon,
  MessageSquareCheckIcon,
  RefreshCwIcon,
  RotateCcwIcon,
  SearchIcon,
} from 'lucide-react';

/** Иконка каждого действия оператора: одна и та же в строке очереди и в карточке. */
export const OPERATOR_ACTION_ICONS: Record<OperatorAction, LucideIcon> = {
  retry_now: RefreshCwIcon,
  query_state: SearchIcon,
  consider_done: CircleCheckIcon,
  resume: RotateCcwIcon,
  resolve: MessageSquareCheckIcon,
};

/**
 * Действие, перед которым интерфейс спрашивает ещё что-то (причину или комментарий): его
 * подпись на кнопке кончается многоточием — «Считать выполненным…».
 */
export const ASKS_BEFORE_RUN: ReadonlySet<OperatorAction> = new Set(['consider_done', 'resolve']);

/**
 * Ручка действия оператора в интерфейсе: запустить и признак, что запрос уже идёт.
 * Кнопка действия рисуется, только когда у действия есть ручка: на страницах нет кнопок,
 * которые ничего не делают.
 */
export interface ActionHandler<Args extends unknown[] = []> {
  run: (...args: Args) => void;
  pending: boolean;
}
