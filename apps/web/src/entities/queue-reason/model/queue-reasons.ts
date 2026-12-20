import type { QueueReason } from '@obmen/contracts';
import {
  ClockAlertIcon,
  FileXIcon,
  GitCompareArrowsIcon,
  HourglassIcon,
  type LucideIcon,
  ScaleIcon,
  ShieldAlertIcon,
} from 'lucide-react';

/** Как причина уходит из очереди (ADR-0016): сама, когда причина исчезла, или её снимает оператор. */
export type QueueReasonLeaving = 'operator' | 'self';

export interface QueueReasonMeta {
  icon: LucideIcon;
  leaving: QueueReasonLeaving;
  /** Пояснение для подсказки: что случилось и как причина уходит. */
  hint: string;
}

/** Иконка, способ ухода и пояснение каждой причины очереди. Подписи причин отдаёт API. */
export const QUEUE_REASON_META: Record<QueueReason, QueueReasonMeta> = {
  slow_delivery: {
    icon: HourglassIcon,
    leaving: 'self',
    hint: 'Доставка не подтверждена дольше порога. Автоповторы продолжаются; задание уйдёт из очереди само, когда исполнитель ответит.',
  },
  no_result: {
    icon: ClockAlertIcon,
    leaving: 'self',
    hint: 'Квитанция есть, результата нет дольше порога. Система сама запрашивает состояние; задание уйдёт, когда придёт итог или оператор закроет задание.',
  },
  format_error: {
    icon: FileXIcon,
    leaving: 'self',
    hint: 'Исполнитель не разобрал наше сообщение, автоповторы остановлены. Задание уйдёт после удачного ручного повтора или закрытия.',
  },
  contradiction: {
    icon: GitCompareArrowsIcon,
    leaving: 'operator',
    hint: 'Исполнитель сообщил второй итог, не совпадающий с первым; задание сохранило первый. Снимает только оператор: «Отметить разобранным».',
  },
  after_close: {
    icon: ShieldAlertIcon,
    leaving: 'operator',
    hint: 'Исполнитель сообщил новое по заданию, закрытому без подтверждения: выплата могла пройти дважды. Снимает только оператор: «Отметить разобранным».',
  },
  discrepancy: {
    icon: ScaleIcon,
    leaving: 'operator',
    hint: 'Сверка нашла несовпадение, которое нельзя устранить автоматически. Снимает только оператор: «Отметить разобранным».',
  },
};

/**
 * Причины двумя группами в порядке очереди (решение пользователя на этапе 6): сначала те, что
 * снимает оператор, — за ними риск двойной выплаты; затем уходящие сами — в порядке ADR-0016.
 * API отдаёт группы в порядке ADR-0016, переставляет интерфейс.
 */
export const QUEUE_REASON_GROUPS: ReadonlyArray<{
  leaving: QueueReasonLeaving;
  label: string;
  reasons: readonly QueueReason[];
}> = [
  {
    leaving: 'operator',
    label: 'Снимает оператор',
    reasons: ['after_close', 'contradiction', 'discrepancy'],
  },
  {
    leaving: 'self',
    label: 'Уходят сами',
    reasons: ['slow_delivery', 'no_result', 'format_error'],
  },
];

/** Порядок причин в очереди «Все» и в колонке причин. */
export const QUEUE_REASON_ORDER: readonly QueueReason[] = QUEUE_REASON_GROUPS.flatMap(
  (group) => group.reasons,
);

/** Подпись способа ухода в строке причины: «уходит сама», «снимает оператор». */
export const LEAVING_LABELS: Record<QueueReasonLeaving, string> = {
  self: 'уходит сама',
  operator: 'снимает оператор',
};
