import { AUDIT_ACTION_LABELS, AUDIT_ACTIONS } from '@obmen/contracts';
import type { ReactNode } from 'react';
import { Button } from '@/shared/ui/button';
import { MultiSelectFilter } from '@/shared/ui/multi-select-filter';
import { PeriodPicker } from '@/shared/ui/period-picker';
import { hasFilters, type JournalFilters as Filters, NO_FILTERS } from '../model/journal-search';
import { ActorFilter } from './ActorFilter';

/** Виды действия в порядке и с подписями контрактов: новый вид появляется здесь сам. */
const KIND_ITEMS = AUDIT_ACTIONS.map((kind) => ({ value: kind, label: AUDIT_ACTION_LABELS[kind] }));

/** На широком экране поля фильтров — во всю ширину колонки. */
const FULL_WIDTH = 'xl:w-full xl:justify-between';

/**
 * Фильтры колонкой слева (вариант C этапа 6): автор, вид действия, период. Уже 1280 px колонка
 * становится строкой над таблицей и подписи полей скрываются: значение на кнопке говорит само.
 */
export function JournalFilters({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange: (change: Partial<Filters>) => void;
}) {
  return (
    <div
      role="search"
      aria-label="Фильтры журнала"
      className="flex flex-wrap items-end gap-2 xl:flex-col xl:items-stretch xl:gap-4"
    >
      <FilterField title="Автор">
        <ActorFilter
          value={filters.actor}
          onValueChange={(actor) => onChange({ actor })}
          className={FULL_WIDTH}
        />
      </FilterField>
      <FilterField title="Вид действия">
        <MultiSelectFilter
          items={KIND_ITEMS}
          value={filters.kind}
          onValueChange={(kind) => onChange({ kind })}
          label="Вид действия"
          allLabel="Все действия"
          countLabel={(count) => `Видов действия: ${count}`}
          className={FULL_WIDTH}
        />
      </FilterField>
      <FilterField title="Период">
        <PeriodPicker
          label="Период"
          placeholder="Весь период"
          value={filters.period}
          onValueChange={(period) => onChange({ period })}
          className="xl:w-full xl:justify-start"
        />
      </FilterField>
      {hasFilters(filters) && (
        <Button variant="ghost" className="xl:self-start" onClick={() => onChange(NO_FILTERS)}>
          Сбросить фильтры
        </Button>
      )}
    </div>
  );
}

/**
 * Подпись над полем — только на широком экране и только для глаз: у самого поля своё
 * доступное имя.
 */
function FilterField({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span aria-hidden className="text-xs text-muted-foreground max-xl:hidden">
        {title}
      </span>
      {children}
    </div>
  );
}
