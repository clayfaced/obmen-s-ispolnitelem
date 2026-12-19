import { TASK_STATUS_LABELS, TASK_STATUSES, type TaskStatus } from '@obmen/contracts';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/ui/select';

const STATUS_ITEMS = TASK_STATUSES.map((status) => ({
  value: status,
  label: TASK_STATUS_LABELS[status],
}));

/** Выбор нескольких статусов; ничего не выбрано — все статусы. */
export function StatusFilter({
  value,
  onValueChange,
}: {
  value: TaskStatus[];
  onValueChange: (statuses: TaskStatus[]) => void;
}) {
  return (
    <Select
      items={STATUS_ITEMS}
      multiple
      value={value}
      onValueChange={(statuses) => onValueChange(statuses)}
    >
      <SelectTrigger aria-label="Статус">
        <SelectValue>{(selected: TaskStatus[]) => statusSummary(selected)}</SelectValue>
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start" className="w-auto">
        <SelectGroup>
          {STATUS_ITEMS.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

function statusSummary(selected: TaskStatus[]): string {
  const [only] = selected;
  if (only === undefined) return 'Все статусы';
  if (selected.length === 1) return TASK_STATUS_LABELS[only];
  return `Статусы: ${selected.length}`;
}
