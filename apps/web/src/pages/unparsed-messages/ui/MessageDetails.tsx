import type { UnparsedMessage } from '@obmen/contracts';
import { type ReactNode, useRef } from 'react';
import { Link } from 'react-router';
import { OPERATOR_ACTION_ICONS, ResolveForm } from '@/entities/operator-action';
import { operatorTaskPath } from '@/shared/config/routes';
import { formatPreciseDateTime, formatTaskNumber } from '@/shared/lib/format';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Button } from '@/shared/ui/button';

const ResolveIcon = OPERATOR_ACTION_ICONS.resolve;

interface MessageDetailsProps {
  id: string;
  message: UnparsedMessage;
  /** Открыта форма комментария. */
  resolving: boolean;
  /** Разбор отправляется. */
  pending: boolean;
  /** Последний разбор не удался; `null` — ошибки нет. */
  error: unknown;
  onStartResolve: () => void;
  onResolve: (comment: string) => void;
  onCancel: () => void;
}

/**
 * Раскрытая строка: текст целиком моноширинным шрифтом с переносом, слева; справа — поля
 * и разбор: кто, когда и с каким комментарием, а у неразобранного — «Отметить разобранным…»,
 * комментарий вводится тут же, без диалога, как у записи очереди в карточке (вариант C
 * этапа 6 «Разбор на месте»). После «Отмены» фокус возвращается на кнопку.
 */
export function MessageDetails({
  id,
  message,
  resolving,
  pending,
  error,
  onStartResolve,
  onResolve,
  onCancel,
}: MessageDetailsProps) {
  const returnFocus = useRef(false);
  return (
    <div id={id} className="grid gap-4 py-1 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section aria-label="Текст как пришёл" className="min-w-0">
        {message.body === '' ? (
          <p className="text-sm text-muted-foreground">Пустое тело</p>
        ) : (
          <pre className="max-h-96 overflow-auto rounded-md border bg-background p-3 font-mono text-xs break-all whitespace-pre-wrap">
            {message.body}
          </pre>
        )}
      </section>

      <div className="flex min-w-0 flex-col gap-4">
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          <Field term="Пришло">{formatPreciseDateTime(message.receivedAt)}</Field>
          <Field term="Источник">{message.sourceLabel}</Field>
          <Field term="Разбор приложением">{message.parseResultLabel}</Field>
          <Field term="Ключ операции">
            {message.operationKey === null ? (
              <span className="text-muted-foreground">не найден в тексте</span>
            ) : (
              <span className="font-mono text-xs break-all select-all">{message.operationKey}</span>
            )}
          </Field>
          <Field term="Задание">
            {message.taskNumber === null ? (
              <span className="text-muted-foreground">
                {message.operationKey === null ? 'нет' : 'с этим ключом у нас нет'}
              </span>
            ) : (
              <Link
                to={operatorTaskPath(message.taskNumber)}
                className="font-medium underline underline-offset-4"
              >
                {formatTaskNumber(message.taskNumber)}
              </Link>
            )}
          </Field>
          {message.resolution !== null && (
            <>
              <Field term="Разобрал">
                {message.resolution.by.name}, {formatPreciseDateTime(message.resolution.at)}
              </Field>
              <Field term="Комментарий">
                <span className="whitespace-pre-wrap">{message.resolution.comment}</span>
              </Field>
            </>
          )}
        </dl>

        {message.resolution === null &&
          (resolving ? (
            <ResolveForm
              pending={pending}
              onSubmit={onResolve}
              onCancel={() => {
                returnFocus.current = true;
                onCancel();
              }}
            />
          ) : (
            <Button
              ref={(button) => {
                if (button === null || !returnFocus.current) return;
                returnFocus.current = false;
                button.focus();
              }}
              variant="outline"
              size="sm"
              className="w-fit"
              onClick={onStartResolve}
            >
              <ResolveIcon data-icon="inline-start" aria-hidden />
              Отметить разобранным…
            </Button>
          ))}
        {error !== null && <ApiErrorAlert error={error} />}
      </div>
    </div>
  );
}

function Field({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}
