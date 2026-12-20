import type { RuleContext } from './decision.js';
import {
  STATUS_LABELS,
  type Status,
  type TaskRules,
  type TextMoment,
  type TextPart,
} from './model.js';
import { stateReasons } from './reasons.js';
import { statusOf, techStateOf } from './status.js';
import { rejectionPhrase } from './phrase.js';

/**
 * Факт парой «поле — значение». Момент (`dateTime`) интерфейс показывает полной датой
 * в поясе браузера.
 */
export type InitiatorFact = { term: string; text: string } | { term: string; dateTime: Date };

/** Предупреждение под статусом и рядом с ним — факты, например у кого уточнить. */
export interface InitiatorWarning {
  text: string;
  facts: InitiatorFact[];
}

export interface InitiatorView {
  status: Status;
  statusLabel: string;
  /** «Ваше действие: требуется» — только у «Отклонено» без замены. */
  actionRequired: boolean;
  actionLine: 'Ваше действие: требуется' | 'Ваше действие: не требуется';
  /** Пояснение человеческим языком: чего ждать. Пустое, если всё сказано фактами. */
  text: TextPart[];
  /** Пояснение к самому статусу — в подсказке у него. */
  statusHint: string | null;
  /** Предупреждение у «Закрыто без подтверждения» (ADR-0008). */
  warning: InitiatorWarning | null;
  /** Факты под статусом парами «поле — значение». */
  facts: InitiatorFact[];
}

export interface InitiatorViewContext extends RuleContext {
  /** Номер исправленного задания, которое заменило это; null — замены нет. */
  replacedByNumber: number | null;
  /** Имя оператора, который закрыл задание; null — не закрывалось или неизвестно (ADR-0008). */
  closedByName: string | null;
}

/**
 * Предупреждение у «Закрыто без подтверждения» (ADR-0008): в карточке и в подсказке у строки
 * «Моих заданий».
 */
export const CLOSED_TASK_WARNING =
  'Не создавайте такое же задание повторно, не уточнив у оператора: исходное могло быть исполнено.';

/** Собирает текст из частей; `formatMoment` превращает момент в слова, например «в 12:03». */
export function renderText(
  parts: readonly TextPart[],
  formatMoment: (moment: TextMoment) => string,
): string {
  return parts.map((part) => (typeof part === 'string' ? part : formatMoment(part))).join('');
}

function explain(
  task: TaskRules,
  ctx: InitiatorViewContext,
): Omit<InitiatorView, 'status' | 'statusLabel' | 'actionLine'> {
  const reasons = stateReasons(task, ctx).map((r) => r.reason);
  const quiet = { statusHint: null, warning: null, facts: [] };
  const plain = (text: string) => ({ actionRequired: false, text: [text], ...quiet });

  switch (statusOf(task)) {
    case 'sending':
      if (techStateOf(task) === 'stopped_format_error') {
        return plain('Задержка, оператор разбирается.');
      }
      if (task.failingSince !== null) {
        return {
          actionRequired: false,
          text: [
            'Исполнитель недоступен ',
            { since: task.failingSince },
            ', повторяем автоматически.' +
              (reasons.includes('slow_delivery') ? ' Оператор в курсе.' : ''),
          ],
          ...quiet,
        };
      }
      return plain('Передаём задание исполнителю.');

    case 'accepted':
      return plain(
        reasons.includes('no_result')
          ? 'Исполнитель принял задание, но результата долго нет. Задержка, оператор разбирается.'
          : 'Исполнитель принял задание. Ждём результат.',
      );

    case 'done':
      return {
        actionRequired: false,
        text: [
          `Выплата произведена: платёжный документ ${task.paymentDocument}, исполнено `,
          ...(task.executedAt ? [{ at: task.executedAt }] : []),
          '.' +
            (task.everClosed
              ? ' Раньше оператор закрывал задание без подтверждения, результат пришёл позже.'
              : ''),
        ],
        ...quiet,
      };

    case 'rejected':
      return ctx.replacedByNumber === null
        ? {
            actionRequired: true,
            text: [
              `${rejectionPhrase('Исполнитель отказал', task.rejectionText)}. Создайте исправленное задание.`,
            ],
            ...quiet,
          }
        : plain(
            `${rejectionPhrase('Исполнитель отказал', task.rejectionText)}. Заменено исправленным заданием № ${ctx.replacedByNumber}.`,
          );

    case 'closed':
      // Абзац из причины, времени и оговорок читался как противоречие: факты — парами,
      // оговорка о будущем результате — в подсказке у статуса. Имя закрывшего — рядом
      // с предупреждением: оно велит уточнить у оператора (ADR-0008).
      return {
        actionRequired: false,
        text: [],
        statusHint:
          'Исполнитель не подтвердил исполнение. Если результат придёт позже, статус сменится на «Выполнено».',
        warning: {
          text: CLOSED_TASK_WARNING,
          facts: ctx.closedByName === null ? [] : [{ term: 'Кто закрыл', text: ctx.closedByName }],
        },
        facts: [
          ...(task.closedAt ? [{ term: 'Время закрытия', dateTime: task.closedAt }] : []),
          { term: 'Причина закрытия', text: task.closeReason ?? '' },
          ...(task.infoKind === 'receipt'
            ? [{ term: 'Исполнитель', text: 'принял задание, результата нет' }]
            : []),
        ],
      };
  }
}

/** Что видит инициатор: статус, «Ваше действие» и пояснение (ADR-0004, ADR-0008, ADR-0011). */
export function initiatorView(task: TaskRules, ctx: InitiatorViewContext): InitiatorView {
  const status = statusOf(task);
  const explanation = explain(task, ctx);
  return {
    status,
    statusLabel: STATUS_LABELS[status],
    actionLine: explanation.actionRequired
      ? 'Ваше действие: требуется'
      : 'Ваше действие: не требуется',
    ...explanation,
  };
}
