import type { Recipient } from '@obmen/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useDebouncedValue } from '@/shared/lib/use-debounced-value';
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from '@/shared/ui/combobox';
import { recipientsQuery } from '../api/recipients';

interface RecipientComboboxProps {
  id: string;
  value: Recipient | null;
  onChange: (recipient: Recipient | null) => void;
  onBlur: () => void;
  invalid: boolean;
}

/** Получатель из справочника: поиск по названию идёт на сервере по мере ввода. */
export function RecipientCombobox({
  id,
  value,
  onChange,
  onBlur,
  invalid,
}: RecipientComboboxProps) {
  // Форма исправленного задания открывается с получателем: его название сразу в поле.
  const [inputValue, setInputValue] = useState(value?.name ?? '');
  // Пока в поле название выбранного получателя, список показывает весь справочник.
  const search = value !== null && inputValue === value.name ? '' : inputValue.trim();
  const recipients = useQuery({
    ...recipientsQuery(useDebouncedValue(search, 250)),
    placeholderData: keepPreviousData,
  });

  return (
    <Combobox<Recipient>
      items={recipients.data?.items ?? []}
      filter={null}
      value={value}
      onValueChange={onChange}
      inputValue={inputValue}
      onInputValueChange={setInputValue}
      itemToStringLabel={(recipient) => recipient.name}
      isItemEqualToValue={(item, selected) => item.id === selected.id}
    >
      <ComboboxInput
        id={id}
        placeholder="Начните вводить название"
        aria-invalid={invalid}
        onBlur={onBlur}
        showClear={value !== null}
        className="w-full"
      />
      <ComboboxContent>
        <ComboboxEmpty>
          {recipients.isFetching ? 'Ищем…' : 'В справочнике нет такого получателя'}
        </ComboboxEmpty>
        <ComboboxList>
          {(recipient: Recipient) => (
            <ComboboxItem key={recipient.id} value={recipient}>
              {recipient.name}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}
