import type { ReconciliationRunRef } from '@obmen/contracts';
import { reconciliationRunPath } from '@/shared/config/routes';
import { formatShortDateTime } from '@/shared/lib/format';
import { TextLink } from '@/shared/ui/text-link';

/**
 * Запуск сверки, по итогам которого изменилось задание или появилась запись очереди, и кто его
 * начал (ADR-0014): «сверка 20 дек. 2026, 12:03, запустил Олег Миронов». `to` — куда ведёт
 * ссылка, по умолчанию — страница запуска.
 */
export function RunRef({ run, to }: { run: ReconciliationRunRef; to?: string }) {
  return (
    <span>
      <TextLink to={to ?? reconciliationRunPath(run.id)} inText>
        сверка {formatShortDateTime(run.startedAt)}
      </TextLink>
      , запустил {run.startedBy.name}
    </span>
  );
}
