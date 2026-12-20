import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/ui/select';

export interface FilterItem<Value extends string> {
  value: Value;
  label: string;
}

interface MultiSelectFilterProps<Value extends string> {
  items: readonly FilterItem<Value>[];
  value: Value[];
  onValueChange: (value: Value[]) => void;
  /** Подпись для чтения с экрана: «Статус». */
  label: string;
  /** Что на кнопке, когда ничего не выбрано: «Все статусы». */
  allLabel: string;
  /** Что на кнопке, когда выбрано несколько: «Статусы: 3». */
  countLabel: (count: number) => string;
  /** Классы кнопки: например, ширина в колонке фильтров. */
  className?: string;
}

/** Фильтр списка с выбором нескольких значений; ничего не выбрано — все значения. */
export function MultiSelectFilter<Value extends string>({
  items,
  value,
  onValueChange,
  label,
  allLabel,
  countLabel,
  className,
}: MultiSelectFilterProps<Value>) {
  return (
    <Select items={items} multiple value={value} onValueChange={(next) => onValueChange(next)}>
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue>
          {(selected: Value[]) => {
            const [only] = selected;
            if (only === undefined) return allLabel;
            if (selected.length === 1) return items.find((item) => item.value === only)?.label;
            return countLabel(selected.length);
          }}
        </SelectValue>
      </SelectTrigger>
      {/* Подписи длиннее кнопки: список шириной по содержимому. */}
      <SelectContent alignItemWithTrigger={false} align="start" className="w-auto">
        <SelectGroup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
