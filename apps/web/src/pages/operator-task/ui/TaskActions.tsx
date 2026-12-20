import type { OperatorActionAvailability, OperatorTaskCard } from '@obmen/contracts';
import { Loader2Icon } from 'lucide-react';
import { useId } from 'react';
import { ASKS_BEFORE_RUN, OPERATOR_ACTION_ICONS } from '@/features/operator-action';
import { ActionButton } from '@/shared/ui/action-button';
import { Separator } from '@/shared/ui/separator';
import {
  type CardActionHandlers,
  primaryActionOf,
  type TaskAction,
} from '../model/action-handlers';
import { ActionOutcome } from './ActionOutcome';
import { ConsiderDoneDialog } from './ConsiderDoneDialog';

type TaskActionAvailability = OperatorActionAvailability & { action: TaskAction };

/**
 * «Действия» — все действия над заданием из ответа API, кроме «Отметить разобранным»: оно
 * у записи очереди. Главное по техническому состоянию — первым и основным стилем, «Считать
 * выполненным…» — последним, за разделителем (F25), и спрашивает причину в диалоге. Недоступное —
 * неактивная кнопка с причиной в подсказке. Рисуются только действия с ручкой. Под кнопками —
 * итог последнего действия.
 */
export function TaskActions({
  task,
  handlers,
}: {
  task: OperatorTaskCard;
  handlers: CardActionHandlers;
}) {
  const headingId = useId();
  const connected = task.actions.filter(
    (action): action is TaskActionAvailability =>
      action.action !== 'resolve' && handlers.task[action.action] !== undefined,
  );
  if (connected.length === 0) return null;

  const primary = primaryActionOf(task.techState);
  const ordinary = connected
    .filter((action) => action.action !== 'consider_done')
    .sort((a, b) => Number(b.action === primary) - Number(a.action === primary));
  const closing = connected.find((action) => action.action === 'consider_done');

  const button = (availability: TaskActionAvailability) => {
    const handler = handlers.task[availability.action];
    if (handler === undefined) return null;
    const Icon = handler.pending ? Loader2Icon : OPERATOR_ACTION_ICONS[availability.action];
    return (
      <ActionButton
        key={availability.action}
        variant={availability.action === primary ? 'default' : 'outline'}
        className="w-full justify-start"
        unavailableReason={availability.reason}
        aria-busy={handler.pending || undefined}
        onClick={handler.run}
      >
        <Icon
          data-icon="inline-start"
          className={handler.pending ? 'animate-spin' : undefined}
          aria-hidden
        />
        {availability.label}
        {ASKS_BEFORE_RUN.has(availability.action) && '…'}
      </ActionButton>
    );
  };

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2">
      <h2 id={headingId} className="font-semibold">
        Действия
      </h2>
      {ordinary.map(button)}
      {closing !== undefined && (
        <>
          <Separator className="my-1" />
          {button(closing)}
        </>
      )}
      {handlers.considerDone !== undefined && (
        <ConsiderDoneDialog taskNumber={task.number} dialog={handlers.considerDone} />
      )}
      <ActionOutcome outcome={handlers.outcome} onDismiss={handlers.dismissOutcome} />
    </section>
  );
}
