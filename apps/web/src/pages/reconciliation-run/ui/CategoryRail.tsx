import {
  CRITICAL_MISMATCH_CATEGORIES,
  MISMATCH_CATEGORIES,
  type MismatchCategory,
  RECONCILIATION_CATEGORY_LABELS,
  type ReconciliationRun,
  WARNING_MISMATCH_CATEGORIES,
} from '@obmen/contracts';
import { LayersIcon, TriangleAlertIcon } from 'lucide-react';
import { reconciliationRunPath } from '@/shared/config/routes';
import { CategoryRail as Rail, RailItem } from '@/shared/ui/category-rail';
import { type RunSearch, searchWithCategory } from '../model/run-search';

const countFormat = new Intl.NumberFormat('ru-RU');

/**
 * Итог по категориям колонкой слева (вариант C этапа 6): каждая категория несовпадений — фильтр
 * таблицы с числом. Критические отмечены красным знаком, с предупреждением о двойной выплате —
 * тем же знаком янтарным (DESIGN.md: янтарный — значкам предупреждения): заметно, но не как критическое. Ниже — сколько совпало и сколько
 * сверено. Уже 1280 px колонка становится строкой над таблицей. Фильтр — ссылка: он лежит в адресе.
 */
export function CategoryRail({ run, search }: { run: ReconciliationRun; search: RunSearch }) {
  const counts = countByCategory(run);
  const path = reconciliationRunPath(run.id);

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <Rail label="Итог сверки">
        <RailItem
          icon={<LayersIcon aria-hidden />}
          label="Все несовпадения"
          count={run.mismatches.length}
          to={path + searchWithCategory(search, null)}
          active={search.category === null}
        />
        {MISMATCH_CATEGORIES.map((category) => (
          <RailItem
            key={category}
            icon={<CategoryMark category={category} />}
            label={RECONCILIATION_CATEGORY_LABELS[category]}
            count={counts[category]}
            to={path + searchWithCategory(search, category)}
            active={search.category === category}
          />
        ))}
      </Rail>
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
    return <TriangleAlertIcon className="text-destructive" aria-label="Критично" />;
  }
  if (WARNING_MISMATCH_CATEGORIES.includes(category)) {
    return <TriangleAlertIcon className="text-warning" aria-label="Возможна двойная выплата" />;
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
