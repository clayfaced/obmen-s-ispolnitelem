import { min, subMonths } from 'date-fns';
import { CalendarIcon } from 'lucide-react';
import { useState } from 'react';
import type { DateRange } from 'react-day-picker';
import { ru } from 'react-day-picker/locale';
import { type DayPeriod, EMPTY_PERIOD, formatPeriod } from '@/shared/lib/period';
import { Button } from '@/shared/ui/button';
import { Calendar } from '@/shared/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/ui/popover';

interface PeriodPickerProps {
  value: DayPeriod;
  onValueChange: (period: DayPeriod) => void;
  /** Что за период: «Создано» — на кнопке перед датами. */
  label: string;
  /** Надпись на кнопке, пока период не выбран. */
  placeholder: string;
  /** Можно ли сбросить период: `false`, если без периода страница не имеет смысла (отчёт). */
  clearable?: boolean;
  /** Классы кнопки: например, ширина в колонке фильтров. */
  className?: string;
}

/**
 * Выбор периода из календарных дней: Popover с Calendar (react-day-picker, локаль `ru`).
 * Первый щелчок — начало, второй — конец: период применяется, и календарь закрывается.
 * Закрытый на середине выбор не меняет период.
 */
export function PeriodPicker({
  value,
  onValueChange,
  label,
  placeholder,
  clearable = true,
  className,
}: PeriodPickerProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<DateRange | undefined>(undefined);
  const empty = value.from === null && value.to === null;
  const today = new Date();

  function choose(period: DayPeriod) {
    onValueChange(period);
    setOpen(false);
  }

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(toRange(value));
        setOpen(next);
      }}
    >
      <PopoverTrigger render={<Button variant="outline" className={className} />}>
        <CalendarIcon data-icon="inline-start" />
        {empty ? placeholder : `${label}: ${formatPeriod(value, today)}`}
      </PopoverTrigger>
      <PopoverContent className="w-auto" align="start">
        <Calendar
          mode="range"
          locale={ru}
          numberOfMonths={2}
          resetOnSelect
          defaultMonth={defaultMonthOf(value, today)}
          disabled={{ after: today }}
          selected={draft}
          onSelect={(range) => {
            setDraft(range);
            if (range?.from !== undefined && range.to !== undefined) {
              choose({ from: range.from, to: range.to });
            }
          }}
        />
        {clearable && !empty && (
          <Button
            variant="ghost"
            size="sm"
            className="self-start"
            onClick={() => choose(EMPTY_PERIOD)}
          >
            Сбросить период
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Первый из двух показанных месяцев: месяц начала периода, но не позже прошлого — иначе второй
 * месяц целиком в будущем, а его дни закрыты.
 */
function defaultMonthOf(period: DayPeriod, today: Date): Date {
  const lastMonth = subMonths(today, 1);
  return period.from === null ? lastMonth : min([period.from, lastMonth]);
}

function toRange(period: DayPeriod): DateRange | undefined {
  if (period.from === null && period.to === null) return undefined;
  return { from: period.from ?? undefined, to: period.to ?? undefined };
}
