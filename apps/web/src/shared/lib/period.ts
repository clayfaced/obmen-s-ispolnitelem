import { addDays, format, isSameYear, isValid, parse, startOfDay } from 'date-fns';
import { ru } from 'date-fns/locale';

/** Период из календарных дней в поясе браузера; любой конец может быть не задан. */
export interface DayPeriod {
  from: Date | null;
  to: Date | null;
}

export const EMPTY_PERIOD: DayPeriod = { from: null, to: null };

const DAY_FORMAT = 'yyyy-MM-dd';

/** День из адреса страницы («2026-12-19») в полночь по поясу браузера; не дата — `null`. */
export function parseDay(text: string | null): Date | null {
  if (text === null) return null;
  const day = parse(text, DAY_FORMAT, new Date());
  return isValid(day) && format(day, DAY_FORMAT) === text ? day : null;
}

/** День для адреса страницы: «2026-12-19». */
export function formatDay(day: Date): string {
  return format(day, DAY_FORMAT);
}

/**
 * Период из дней в моменты для API: от начала первого дня включительно до начала дня после
 * последнего, не включая. Так последний день входит в период целиком в поясе браузера.
 */
export function periodToInstants(period: DayPeriod): { from?: string; to?: string } {
  return {
    ...(period.from !== null && { from: startOfDay(period.from).toISOString() }),
    ...(period.to !== null && { to: addDays(startOfDay(period.to), 1).toISOString() }),
  };
}

/** Период для кнопки фильтра: «1–19 декабря», «с 1 декабря», «по 19 декабря 2025». */
export function formatPeriod(period: DayPeriod, now = new Date()): string {
  const day = (date: Date) =>
    format(date, isSameYear(date, now) ? 'd MMMM' : 'd MMMM yyyy', { locale: ru });
  const { from, to } = period;
  if (from !== null && to !== null) {
    if (from.getTime() === to.getTime()) return day(from);
    return `${day(from)} – ${day(to)}`;
  }
  if (from !== null) return `с ${day(from)}`;
  if (to !== null) return `по ${day(to)}`;
  return '';
}
