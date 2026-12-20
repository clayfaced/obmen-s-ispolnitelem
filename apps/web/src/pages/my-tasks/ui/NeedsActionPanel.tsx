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
import { Alert, AlertTitle } from '@/shared/ui/alert';
import { Badge } from '@/shared/ui/badge';
import { myTasksQuery } from '../api/my-tasks';

/** Сколько заданий показывает блок; остальные — по ссылке на фильтр. */
const SHOWN = 5;

const NEEDS_ACTION_QUERY = new URLSearchParams({ needsAction: 'true' }).toString();

/**
 * Блок «Требуют моего действия» над таблицей: задания, которые ждут инициатора, видны сразу,
 * без фильтра (F37). Показывает до пяти последних изменённых и ссылку на полный фильтр;
 * пока таких заданий нет, блока нет. В строке — «Создать исправленное».
 *
 * Блок внимания по DESIGN.md — красный `Alert`: от инициатора ждут действия. Блок не объявляется
 * сам (`role="region"` вместо `alert`): он стоит на странице постоянно, а не появляется в ответ
 * на действие; счётчик в шапке и так говорит, сколько заданий ждут.
 */
export function NeedsActionPanel({ showAllHref }: { showAllHref: string }) {
  const headingId = useId();
  const tasks = useQuery(myTasksQuery(NEEDS_ACTION_QUERY));
  const total = tasks.data?.total ?? 0;
  if (tasks.data === undefined || total === 0) return null;

  return (
    <Alert variant="destructive" role="region" aria-labelledby={headingId} className="px-4 py-3">
      <CircleXIcon aria-hidden />
      <AlertTitle className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 id={headingId} className="flex items-center gap-2">
          Требуют моего действия
          <Badge variant="counter">{total}</Badge>
        </h2>
        {/* Ссылка — синим, как всё нажимаемое (The Action-Only Blue Rule). */}
        <Link to={showAllHref} className="font-medium text-primary">
          {total > SHOWN ? `Показать все ${total}` : 'Показать в таблице'}
        </Link>
      </AlertTitle>
      {/* Список — прямо в сетке блока, под заголовком: описание блока подчёркивает ссылки,
          а в строке есть ссылка-кнопка. На узком экране список занимает и колонку значка. */}
      <ul className="col-span-full mt-1 flex flex-col divide-y divide-destructive/15 md:col-span-1 md:col-start-2">
        {tasks.data.items.slice(0, SHOWN).map((task) => (
          <li
            key={task.number}
            className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-1.5 md:grid-cols-[7rem_1fr_9rem_11rem_auto]"
          >
            <Link
              to={initiatorTaskPath(task.number)}
              className="font-medium tabular-nums underline-offset-4 hover:underline"
            >
              {formatTaskNumber(task.number)}
            </Link>
            {/* На узком экране: номер и сумма — первой строкой, получатель — второй, время
                и кнопка — третьей; с `md` — всё в одну строку колонками сетки. */}
            <span className="min-w-0 break-words max-md:col-span-2 max-md:row-start-2">
              {task.recipient.name}
            </span>
            <span className="text-right tabular-nums max-md:col-start-2 max-md:row-start-1">
              {formatAmount(task.amountKopecks)}
            </span>
            <div className="col-span-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 md:contents">
              <time
                dateTime={task.updatedAt}
                title={formatDateTime(task.updatedAt)}
                className="text-muted-foreground tabular-nums"
              >
                {formatShortDateTime(task.updatedAt)}
              </time>
              <CreateCorrectedLink number={task.number} className="md:justify-self-end" />
            </div>
          </li>
        ))}
      </ul>
    </Alert>
  );
}
