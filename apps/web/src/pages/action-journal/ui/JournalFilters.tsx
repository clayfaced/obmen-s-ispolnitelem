import { AUDIT_ACTION_LABELS, AUDIT_ACTIONS } from '@obmen/contracts';
import { Button } from '@/shared/ui/button';
import { MultiSelectFilter } from '@/shared/ui/multi-select-filter';
import { PeriodPicker } from '@/shared/ui/period-picker';
import { hasFilters, type JournalFilters as Filters, NO_FILTERS } from '../model/journal-search';
import { ActorFilter } from './ActorFilter';

/** Виды действия в порядке и с подписями контрактов: новый вид появляется здесь сам. */
const KIND_ITEMS = AUDIT_ACTIONS.map((kind) => ({ value: kind, label: AUDIT_ACTION_LABELS[kind] }));

/**
 * Фильтры панелью над таблицей (DESIGN.md, «Layout → Панель фильтров над таблицей»): автор,
 * вид действия, период — поля разного вида без счётчиков, поэтому не рельса, как у «Всех
 * заданий». Подписей над полями нет: значение на кнопке говорит само («Все авторы», «Все
 * действия», «Весь период»), у каждого поля своё доступное имя. Ширина полей постоянная:
 * выбор не сдвигает соседей.
 */
export function JournalFilters({
  filters,
  onChange,
}: {
  filters: Filters;
  onChange: (change: Partial<Filters>) => void;
}) {
  return (
    <div role="search" aria-label="Фильтры журнала" className="flex flex-wrap items-center gap-2">
      <ActorFilter
        value={filters.actor}
        onValueChange={(actor) => onChange({ actor })}
        className="w-48"
      />
      <MultiSelectFilter
        items={KIND_ITEMS}
        value={filters.kind}
        onValueChange={(kind) => onChange({ kind })}
        label="Вид действия"
        allLabel="Все действия"
        countLabel={(count) => `Видов действия: ${count}`}
        className="w-64"
      />
      <PeriodPicker
        label="Период"
        placeholder="Весь период"
        value={filters.period}
        onValueChange={(period) => onChange({ period })}
      />
      {hasFilters(filters) && (
        <Button variant="ghost" onClick={() => onChange(NO_FILTERS)}>
          Сбросить фильтры
        </Button>
      )}
    </div>
  );
}
