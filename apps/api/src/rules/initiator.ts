import type { RuleContext } from './decision.js';
import { STATUS_LABELS, type Status, type TaskRules } from './model.js';
import { stateReasons } from './reasons.js';
import { statusOf, techStateOf } from './status.js';

/**
 * Часть текста: строка или момент времени. Время показывается в часовом поясе читателя,
 * поэтому ядро отдаёт момент, а не готовые «ЧЧ:ММ».
 */
export type TextPart = string | { at: Date };

export interface InitiatorView {
  status: Status;
  statusLabel: string;
  /** «Ваше действие: требуется» — только у «Отклонено» без замены. */
  actionRequired: boolean;
  actionLine: 'Ваше действие: требуется' | 'Ваше действие: не требуется';
  /** Пояснение человеческим языком: чего ждать. */
  text: TextPart[];
  /** Предупреждение у «Закрыто без подтверждения» (ADR-0008). */
  warning: string | null;
}

export interface InitiatorViewContext extends RuleContext {
  /** Номер исправленного задания, которое заменило это; null — замены нет. */
  replacedByNumber: number | null;
}

/** Собирает текст из частей; `formatTime` превращает момент в строку, например «12:03». */
export function renderText(parts: readonly TextPart[], formatTime: (at: Date) => string): string {
  return parts.map((part) => (typeof part === 'string' ? part : formatTime(part.at))).join('');
}

function explain(
  task: TaskRules,
  ctx: InitiatorViewContext,
): Omit<InitiatorView, 'status' | 'statusLabel' | 'actionLine'> {
  const reasons = stateReasons(task, ctx).map((r) => r.reason);
  const plain = (text: string) => ({ actionRequired: false, text: [text], warning: null });

  switch (statusOf(task)) {
    case 'sending':
      if (techStateOf(task) === 'stopped_format_error') {
        return plain('Задержка, оператор разбирается.');
      }
      if (task.failingSince !== null) {
        return {
          actionRequired: false,
          text: [
            'Исполнитель недоступен с ',
            { at: task.failingSince },
            ', повторяем автоматически.' +
              (reasons.includes('slow_delivery') ? ' Оператор в курсе.' : ''),
          ],
          warning: null,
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
          `Выплата произведена: платёжный документ ${task.paymentDocument}, исполнено в `,
          ...(task.executedAt ? [{ at: task.executedAt }] : []),
          '.' +
            (task.everClosed
              ? ' Раньше оператор закрывал задание без подтверждения, результат пришёл позже.'
              : ''),
        ],
        warning: null,
      };

    case 'rejected':
      return ctx.replacedByNumber === null
        ? {
            actionRequired: true,
            text: [`Исполнитель отказал: ${task.rejectionText}. Создайте исправленное задание.`],
            warning: null,
          }
        : plain(
            `Исполнитель отказал: ${task.rejectionText}. Заменено исправленным заданием № ${ctx.replacedByNumber}.`,
          );

    case 'closed':
      return {
        actionRequired: false,
        text: [
          'Закрыто оператором в ',
          ...(task.closedAt ? [{ at: task.closedAt }] : []),
          `, причина: «${task.closeReason}». Исполнитель не подтвердил исполнение. Если результат придёт позже, статус сменится на «Выполнено».` +
            (task.infoKind === 'receipt'
              ? ' Исполнитель сообщил, что принял задание; результата нет.'
              : ''),
        ],
        warning:
          'Не создавайте такое же задание повторно, не уточнив у оператора: исходное могло быть исполнено.',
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
