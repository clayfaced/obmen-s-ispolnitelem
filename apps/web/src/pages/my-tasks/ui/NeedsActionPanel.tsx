import { useQuery } from '@tanstack/react-query';
import { CircleXIcon } from 'lucide-react';
import { useId } from 'react';
import { Link } from 'react-router';
import { CreateCorrectedLink } from '@/entities/task';
import { initiatorTaskPath } from '@/shared/config/routes';
import {
  formatAmount,
  formatDateTime,
  formatShortDateTime,
  formatTaskNumber,
} from '@/shared/lib/format';
import { Badge } from '@/shared/ui/badge';
import { myTasksQuery } from '../api/my-tasks';

/** Сколько заданий показывает блок; остальные — по ссылке на фильтр. */
const SHOWN = 5;

const NEEDS_ACTION_QUERY = new URLSearchParams({ needsAction: 'true' }).toString();

/**
 * Блок «Требуют моего действия» над таблицей: задания, которые ждут инициатора, видны сразу,
 * без фильтра (F37). Показывает до пяти последних изменённых и ссылку на полный фильтр;
 * пока таких заданий нет, блока нет. В строке — «Создать исправленное».
 */
export function NeedsActionPanel({ showAllHref }: { showAllHref: string }) {
  const headingId = useId();
  const tasks = useQuery(myTasksQuery(NEEDS_ACTION_QUERY));
  const total = tasks.data?.total ?? 0;
  if (tasks.data === undefined || total === 0) return null;

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/5 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="flex items-center gap-2 font-semibold">
          <CircleXIcon className="size-4 text-destructive" aria-hidden />
          Требуют моего действия
          <Badge variant="destructive" className="tabular-nums">
            {total}
          </Badge>
        </h2>
        <Link to={showAllHref} className="text-sm font-medium underline underline-offset-4">
          {total > SHOWN ? `Показать все ${total}` : 'Показать в таблице'}
        </Link>
      </div>
      <ul className="flex flex-col divide-y divide-destructive/15">
        {tasks.data.items.slice(0, SHOWN).map((task) => (
          <li
            key={task.number}
            className="grid grid-cols-[auto_1fr_auto] items-baseline gap-x-4 gap-y-1 py-2 text-sm md:grid-cols-[7rem_1fr_9rem_11rem_auto]"
          >
            <Link
              to={initiatorTaskPath(task.number)}
              className="font-medium tabular-nums underline-offset-4 hover:underline"
            >
              {formatTaskNumber(task.number)}
            </Link>
            <span className="min-w-0 break-words">{task.recipient.name}</span>
            <span className="text-right tabular-nums">{formatAmount(task.amountKopecks)}</span>
            {/* На узком экране время и кнопка — своей строкой под получателем, чтобы кнопка
                не сужала его столбец; с `md` — две последние колонки сетки. */}
            <div className="col-span-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 md:contents">
              <time
                dateTime={task.updatedAt}
                title={formatDateTime(task.updatedAt)}
                className="text-muted-foreground"
              >
                {formatShortDateTime(task.updatedAt)}
              </time>
              <CreateCorrectedLink number={task.number} className="md:justify-self-end" />
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
