import type { UnparsedMessage } from '@obmen/contracts';
import { ResolveInPlace } from '@/features/operator-action';
import { OperatorTaskLink } from '@/entities/task';
import { formatPreciseDateTime, formatTaskNumber } from '@/shared/lib/format';
import { ApiErrorAlert } from '@/shared/ui/api-error-alert';
import { Detail, DetailList } from '@/shared/ui/details';
import { CopyableKey } from '@/shared/ui/copyable-key';
import { textLinkVariants } from '@/shared/ui/text-link';

interface MessageDetailsProps {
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
  message,
  resolving,
  pending,
  error,
  onStartResolve,
  onResolve,
  onCancel,
}: MessageDetailsProps) {
  return (
    <div className="grid gap-4 py-1 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section aria-label="Текст как пришёл" className="min-w-0">
        {message.body === '' ? (
          <p className="text-sm text-muted-foreground">Пустое тело</p>
        ) : (
          <pre className="max-h-96 overflow-auto rounded-lg border bg-card p-3 type-table-secondary font-mono break-all whitespace-pre-wrap">
            {message.body}
          </pre>
        )}
      </section>

      <div className="flex min-w-0 flex-col gap-4">
        <DetailList compact>
          <Detail term="Пришло">{formatPreciseDateTime(message.receivedAt)}</Detail>
          <Detail term="Источник">{message.sourceLabel}</Detail>
          <Detail term="Разбор приложением">{message.parseResultLabel}</Detail>
          <Detail term="Ключ операции">
            {message.operationKey === null ? (
              <span className="text-muted-foreground">не найден в тексте</span>
            ) : (
              <CopyableKey value={message.operationKey} label="Скопировать ключ операции" />
            )}
          </Detail>
          <Detail term="Задание">
            {message.taskNumber === null ? (
              <span className="text-muted-foreground">
                {message.operationKey === null ? 'нет' : 'с этим ключом у нас нет'}
              </span>
            ) : (
              <OperatorTaskLink
                number={message.taskNumber}
                backLabel="К неразобранным сообщениям"
                className={textLinkVariants({ className: 'font-medium tabular-nums' })}
              >
                {formatTaskNumber(message.taskNumber)}
              </OperatorTaskLink>
            )}
          </Detail>
          {message.resolution !== null && (
            <>
              <Detail term="Разобрал">
                {message.resolution.by.name}, {formatPreciseDateTime(message.resolution.at)}
              </Detail>
              <Detail term="Комментарий">
                <span className="whitespace-pre-wrap">{message.resolution.comment}</span>
              </Detail>
            </>
          )}
        </DetailList>

        {message.resolution === null && (
          <ResolveInPlace
            resolving={resolving}
            pending={pending}
            onStart={onStartResolve}
            onSubmit={onResolve}
            onCancel={onCancel}
          />
        )}
        {error !== null && <ApiErrorAlert error={error} />}
      </div>
    </div>
  );
}
