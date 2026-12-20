import { TASK_STATUS_LABELS, TASK_STATUSES, type TaskStatus } from '@obmen/contracts';
import { MultiSelectFilter } from '@/shared/ui/multi-select-filter';

const STATUS_ITEMS = TASK_STATUSES.map((status) => ({
  value: status,
  label: TASK_STATUS_LABELS[status],
}));

/** Фильтр по статусу: несколько статусов; ничего не выбрано — все статусы. */
export function TaskStatusFilter({
  value,
  onValueChange,
}: {
  value: TaskStatus[];
  onValueChange: (statuses: TaskStatus[]) => void;
}) {
  return (
    <MultiSelectFilter
      items={STATUS_ITEMS}
      value={value}
      onValueChange={onValueChange}
      label="Статус"
      allLabel="Все статусы"
      countLabel={(count) => `Статусы: ${count}`}
    />
  );
}
