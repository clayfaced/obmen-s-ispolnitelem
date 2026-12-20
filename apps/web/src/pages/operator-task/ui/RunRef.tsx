import type { ReconciliationRunRef } from '@obmen/contracts';
import { Link } from 'react-router';
import { reconciliationRunPath } from '@/shared/config/routes';
import { formatShortDateTime } from '@/shared/lib/format';

/**
 * Запуск сверки, по итогам которого изменилось задание или появилась запись очереди, и кто его
 * начал (ADR-0014): «сверка 20 дек. 2026, 12:03, запустил Олег Миронов». `to` — куда ведёт
 * ссылка, по умолчанию — страница запуска.
 */
export function RunRef({ run, to }: { run: ReconciliationRunRef; to?: string }) {
  return (
    <span>
      <Link
        to={to ?? reconciliationRunPath(run.id)}
        className="underline underline-offset-4 hover:text-foreground"
      >
        сверка {formatShortDateTime(run.startedAt)}
      </Link>
      , запустил {run.startedBy.name}
    </span>
  );
}
