import { AUDIT_ACTOR_GROUPS, type AuditActorFilter, type AuditActorGroup } from '@obmen/contracts';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { SYSTEM_ACTOR } from '@/shared/lib/format';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/shared/ui/select';
import { auditActorsQuery } from '../api/action-journal';

/** Пункт «Все авторы»: у Select нет пустого значения, поэтому отдельная строка. */
const ALL = 'all';

const GROUP_LABELS: Record<AuditActorGroup, string> = {
  system: SYSTEM_ACTOR,
  operators: 'Все операторы',
  initiators: 'Все инициаторы',
};

function parseValue(value: string | null): AuditActorFilter | null {
  if (value === null || value === ALL) return null;
  return (AUDIT_ACTOR_GROUPS as readonly string[]).includes(value)
    ? (value as AuditActorGroup)
    : Number(value);
}

/**
 * Фильтр по автору: все, Система, все операторы или один из них, все инициаторы или один из них.
 * «Что делали операторы, пока исполнитель был недоступен» — «Все операторы» и период.
 */
export function ActorFilter({
  value,
  onValueChange,
  className,
}: {
  value: AuditActorFilter | null;
  onValueChange: (actor: AuditActorFilter | null) => void;
  className?: string;
}) {
  const actors = useQuery(auditActorsQuery);
  const people = useMemo(() => actors.data?.items ?? [], [actors.data]);
  const operators = people.filter((person) => person.role === 'operator');
  const initiators = people.filter((person) => person.role === 'initiator');
  // Подписи всех значений: по ним кнопка показывает выбранное.
  const items = useMemo(
    () => [
      { value: ALL, label: 'Все авторы' },
      ...AUDIT_ACTOR_GROUPS.map((group) => ({ value: group, label: GROUP_LABELS[group] })),
      ...people.map((person) => ({ value: String(person.id), label: person.name })),
    ],
    [people],
  );

  return (
    <Select
      items={items}
      value={value === null ? ALL : String(value)}
      onValueChange={(next) => onValueChange(parseValue(next))}
    >
      <SelectTrigger aria-label="Автор" className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} align="start" className="w-auto">
        <SelectGroup>
          <SelectItem value={ALL}>Все авторы</SelectItem>
          <SelectItem value="system">{GROUP_LABELS.system}</SelectItem>
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>Операторы</SelectLabel>
          <SelectItem value="operators">{GROUP_LABELS.operators}</SelectItem>
          {operators.map((person) => (
            <SelectItem key={person.id} value={String(person.id)}>
              {person.name}
            </SelectItem>
          ))}
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>Инициаторы</SelectLabel>
          <SelectItem value="initiators">{GROUP_LABELS.initiators}</SelectItem>
          {initiators.map((person) => (
            <SelectItem key={person.id} value={String(person.id)}>
              {person.name}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
