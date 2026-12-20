import { SearchIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from '@/shared/ui/input-group';

interface SearchInputProps {
  /** Текущая строка поиска, например из адреса страницы. */
  value: string;
  /** Новая строка без пробелов по краям: после паузы в наборе или сразу при очистке. */
  onValueChange: (value: string) => void;
  /** Подпись поля и подсказка внутри него. */
  placeholder: string;
  className?: string;
}

/** Пауза в наборе, после которой строка уходит наружу. */
const DELAY_MS = 300;

/**
 * Поле поиска по мере ввода. Наружу уходит не каждая буква, а строка после паузы в наборе.
 * Если строка меняется снаружи (сброс фильтров, «Назад»), поле показывает новую.
 */
export function SearchInput({ value, onValueChange, placeholder, className }: SearchInputProps) {
  const [text, setText] = useState(value);
  const [shownValue, setShownValue] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Строка изменилась снаружи: показать её, если в поле не она же.
  if (value !== shownValue) {
    setShownValue(value);
    if (value !== text.trim()) setText(value);
  }

  useEffect(() => () => clearTimeout(timer.current), []);

  function change(next: string, delay: number) {
    setText(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => onValueChange(next.trim()), delay);
  }

  return (
    <InputGroup className={className}>
      <InputGroupAddon>
        <SearchIcon />
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        // Своя кнопка очистки вместо встроенной в браузер: одна и та же во всех браузерах.
        className="[&::-webkit-search-cancel-button]:hidden"
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        onChange={(event) => change(event.target.value, DELAY_MS)}
      />
      {text !== '' && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label="Очистить поиск"
            onClick={() => change('', 0)}
          >
            <XIcon />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
