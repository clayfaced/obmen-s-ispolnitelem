import { useRef } from 'react';
import { ActionButton } from '@/shared/ui/action-button';
import { OPERATOR_ACTION_ICONS } from '../model/operator-actions';
import { ResolveForm } from './ResolveForm';

const ResolveIcon = OPERATOR_ACTION_ICONS.resolve;

interface ResolveInPlaceProps {
  /** Форма комментария открыта. Решает страница: пока форма открыта, опрос стоит. */
  resolving: boolean;
  /** Разбор отправляется. */
  pending: boolean;
  /** Подпись кнопки без многоточия — в карточке её даёт API. */
  label?: string;
  /** Почему разбор сейчас недоступен; `null` — доступен. */
  unavailableReason?: string | null;
  /** Классы обёртки формы, например наибольшая ширина. */
  formClassName?: string;
  onStart: () => void;
  onSubmit: (comment: string) => void;
  onCancel: () => void;
}

/**
 * «Отметить разобранным…» с комментарием на том же месте, без диалога (решение этапа 6):
 * кнопка открывает {@link ResolveForm}, «Отмена» и Esc закрывают форму и возвращают фокус
 * на кнопку. Одна для записи очереди в карточке, расхождения сверки и неразобранного сообщения.
 */
export function ResolveInPlace({
  resolving,
  pending,
  label = 'Отметить разобранным',
  unavailableReason = null,
  formClassName,
  onStart,
  onSubmit,
  onCancel,
}: ResolveInPlaceProps) {
  const returnFocus = useRef(false);
  if (resolving) {
    return (
      <div className={formClassName}>
        <ResolveForm
          pending={pending}
          onSubmit={onSubmit}
          onCancel={() => {
            returnFocus.current = true;
            onCancel();
          }}
        />
      </div>
    );
  }
  return (
    <ActionButton
      ref={(button: HTMLButtonElement | null) => {
        if (button === null || !returnFocus.current) return;
        returnFocus.current = false;
        button.focus();
      }}
      variant="outline"
      size="sm"
      className="w-fit"
      unavailableReason={unavailableReason}
      onClick={onStart}
    >
      <ResolveIcon data-icon="inline-start" aria-hidden />
      {label}…
    </ActionButton>
  );
}
