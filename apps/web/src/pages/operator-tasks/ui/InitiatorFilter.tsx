import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/shared/ui/select';
import { initiatorsQuery } from '../api/operator-tasks';

/** Пункт «Все инициаторы»: у Select нет пустого значения, поэтому отдельная строка. */
const ALL = 'all';

/** Фильтр по инициатору: один инициатор или все. */
export function InitiatorFilter({
  value,
  onValueChange,
}: {
  value: number | null;
  onValueChange: (initiatorId: number | null) => void;
}) {
  const initiators = useQuery(initiatorsQuery);
  const items = useMemo(
    () => [
      { value: ALL, label: 'Все инициаторы' },
      ...(initiators.data?.items ?? []).map((person) => ({
        value: String(person.id),
        label: person.name,
      })),
    ],
    [initiators.data],
  );

  return (
    <Select
      items={items}
      value={value === null ? ALL : String(value)}
      onValueChange={(next) => onValueChange(next === null || next === ALL ? null : Number(next))}
    >
      <SelectTrigger aria-label="Инициатор">
        <SelectValue />
      </SelectTrigger>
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
