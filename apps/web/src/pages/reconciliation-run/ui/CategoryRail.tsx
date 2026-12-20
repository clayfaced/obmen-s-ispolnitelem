import {
  CRITICAL_MISMATCH_CATEGORIES,
  MISMATCH_CATEGORIES,
  type MismatchCategory,
  RECONCILIATION_CATEGORY_LABELS,
  type ReconciliationRun,
  WARNING_MISMATCH_CATEGORIES,
} from '@obmen/contracts';
import { cn } from 'cn';
import { LayersIcon, TriangleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { reconciliationRunPath } from '@/shared/config/routes';
import { type RunSearch, searchWithCategory } from '../model/run-search';

const LINK =
  'flex items-center gap-2 rounded-md px-2 py-1.5 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-foreground';

const countFormat = new Intl.NumberFormat('ru-RU');

/**
 * Итог по категориям колонкой слева (вариант C этапа 6): каждая категория несовпадений — фильтр
 * таблицы с числом. Критические отмечены красным знаком, с предупреждением о двойной выплате —
 * тем же знаком цветом текста: заметно, но не как критическое. Ниже — сколько совпало и сколько
 * сверено. Уже 1280 px колонка становится строкой над таблицей. Фильтр — ссылка: он лежит в адресе.
 */
export function CategoryRail({ run, search }: { run: ReconciliationRun; search: RunSearch }) {
  const counts = countByCategory(run);
  const path = reconciliationRunPath(run.id);
  const item = (
    category: MismatchCategory | null,
    label: string,
    count: number,
    icon: ReactNode,
  ) => {
    const active = search.category === category;
    return (
      <Link
        key={category ?? 'all'}
        to={path + searchWithCategory(search, category)}
        aria-current={active ? 'true' : undefined}
        className={cn(
          LINK,
          active ? 'bg-muted font-medium' : 'hover:bg-muted/60',
          count === 0 && !active && 'text-muted-foreground',
        )}
      >
        {icon}
        <span className="min-w-0 leading-tight">{label}</span>
        <span className="ml-auto pl-1 tabular-nums">{countFormat.format(count)}</span>
      </Link>
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <nav
        aria-label="Итог сверки"
        className="flex flex-wrap items-center gap-1 text-sm xl:flex-col xl:items-stretch xl:gap-0.5"
      >
        {item(
          null,
          'Все несовпадения',
          run.mismatches.length,
          <LayersIcon className="size-4 shrink-0" aria-hidden />,
        )}
        {MISMATCH_CATEGORIES.map((category) =>
          item(
            category,
            RECONCILIATION_CATEGORY_LABELS[category],
            counts[category],
            <CategoryMark category={category} />,
          ),
        )}
      </nav>
      {run.totals !== null && (
        <dl className="grid max-w-xs grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-2 text-sm text-muted-foreground xl:max-w-none">
          <dt>{RECONCILIATION_CATEGORY_LABELS.match}</dt>
          <dd className="text-right tabular-nums">{countFormat.format(run.totals.match)}</dd>
          <dt>Заданий сверено</dt>
          <dd className="text-right tabular-nums">{countFormat.format(run.taskCount ?? 0)}</dd>
          <dt>Операций исполнителя</dt>
          <dd className="text-right tabular-nums">{countFormat.format(run.operationCount ?? 0)}</dd>
        </dl>
      )}
    </div>
  );
}

/** Отметка категории: критическая, с предупреждением о двойной выплате или никакой. */
function CategoryMark({ category }: { category: MismatchCategory }) {
  if (CRITICAL_MISMATCH_CATEGORIES.includes(category)) {
    return <TriangleAlertIcon className="size-4 shrink-0 text-destructive" aria-label="Критично" />;
  }
  if (WARNING_MISMATCH_CATEGORIES.includes(category)) {
    return <TriangleAlertIcon className="size-4 shrink-0" aria-label="Возможна двойная выплата" />;
  }
  return <span className="size-4 shrink-0" aria-hidden />;
}

/** Несовпадения по категориям — по строкам запуска: итоги считают те же строки, а у незавершённого запуска итогов нет. */
function countByCategory(run: ReconciliationRun): Record<MismatchCategory, number> {
  const counts = Object.fromEntries(MISMATCH_CATEGORIES.map((c) => [c, 0])) as Record<
    MismatchCategory,
    number
  >;
  for (const mismatch of run.mismatches) counts[mismatch.category] += 1;
  return counts;
}
