import type { OperatorQueue, QueueReason } from '@obmen/contracts';
import { LayersIcon, MailWarningIcon } from 'lucide-react';
import { QUEUE_REASON_GROUPS, QUEUE_REASON_META } from '@/entities/queue-reason';
import { routes } from '@/shared/config/routes';
import { CategoryRail, RailGroup, RailItem, RailSeparator } from '@/shared/ui/category-rail';
import { type QueueSearch, queueSearchString } from '../model/queue-search';

interface ReasonRailProps {
  queue: OperatorQueue | undefined;
  /** Заданий в очереди, каждое один раз, даже если оно в нескольких причинах. */
  total: number | undefined;
  unparsedMessages: number | undefined;
  search: QueueSearch;
}

const UNPARSED_HINT =
  'Что прислал исполнитель, а приложение не смогло разобрать. Снимает оператор: «Отметить разобранным».';

const ALL_HINT =
  'Сначала то, что снимает оператор, затем то, что уходит само; внутри причины старые первыми. Задание в нескольких причинах стоит в каждой.';

/**
 * Колонка причин слева: «Все», причины двумя группами — «Снимает оператор» и «Уходят сами» —
 * с числом, внизу — ссылка на неразобранные сообщения. Причина — ссылка на ту же очередь
 * с фильтром: поиск и сортировка сохраняются. Уже 1280 px колонка сворачивается в строку над таблицей:
 * у причин остаются иконка и число, название — у выбранной и в подсказке.
 */
export function ReasonRail({ queue, total, unparsedMessages, search }: ReasonRailProps) {
  const groupOf = (reason: QueueReason) => queue?.groups.find((group) => group.reason === reason);

  return (
    <CategoryRail label="Причины очереди">
      <RailItem
        icon={<LayersIcon aria-hidden />}
        label="Все"
        count={total}
        hint={ALL_HINT}
        to={routes.operator.queue + queueSearchString({ ...search, reason: null })}
        active={search.reason === null}
        compact
      />
      {QUEUE_REASON_GROUPS.map((group) => (
        <RailGroup key={group.leaving} label={group.label}>
          {group.reasons.map((reason) => {
            const Icon = QUEUE_REASON_META[reason].icon;
            return (
              <RailItem
                key={reason}
                icon={<Icon aria-hidden />}
                label={groupOf(reason)?.label ?? ''}
                count={groupOf(reason)?.total}
                hint={QUEUE_REASON_META[reason].hint}
                to={routes.operator.queue + queueSearchString({ ...search, reason })}
                active={search.reason === reason}
                compact
              />
            );
          })}
        </RailGroup>
      ))}
      <RailSeparator />
      <RailGroup>
        <RailItem
          icon={<MailWarningIcon aria-hidden />}
          label="Неразобранные сообщения"
          count={unparsedMessages}
          hint={UNPARSED_HINT}
          to={routes.operator.unparsedMessages}
          active={false}
          compact
        />
      </RailGroup>
    </CategoryRail>
  );
}
