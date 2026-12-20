import { format, isSameDay } from 'date-fns';
import { ru } from 'date-fns/locale';
import type { TextPart } from '@obmen/contracts';

const amountFormat = new Intl.NumberFormat('ru-RU', {
  style: 'currency',
  currency: 'RUB',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Сумма из копеек: «1 250,00 ₽». */
export function formatAmount(kopecks: number): string {
  return amountFormat.format(kopecks / 100);
}

/** Номер задания так, как его называют люди: «№ 1024». */
export function formatTaskNumber(number: number): string {
  return `№ ${number}`;
}

/** Дата и время в поясе браузера: «19 декабря 2026, 12:03». */
export function formatDateTime(iso: string): string {
  return format(new Date(iso), 'd MMMM yyyy, HH:mm', { locale: ru });
}

/** Момент внутри фразы: сегодня — «12:03», в другой день — «18 декабря 12:03». */
export function formatMoment(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return isSameDay(date, now)
    ? format(date, 'HH:mm', { locale: ru })
    : format(date, 'd MMMM HH:mm', { locale: ru });
}

/** Дата и время в списке, коротко и в поясе браузера: «19 дек. 2026, 12:03». */
export function formatShortDateTime(iso: string): string {
  return format(new Date(iso), 'd MMM yyyy, HH:mm', { locale: ru });
}

/** Время события обмена с секундами: «19 дек. 2026, 12:03:15». */
export function formatPreciseDateTime(iso: string): string {
  return format(new Date(iso), 'd MMM yyyy, HH:mm:ss', { locale: ru });
}

/** «Когда» внутри фразы: сегодня — «в 12:03», в другой день — «18 декабря в 12:03». */
export function formatWhen(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return isSameDay(date, now)
    ? format(date, "'в' HH:mm", { locale: ru })
    : format(date, "d MMMM 'в' HH:mm", { locale: ru });
}

/** «С какого момента» внутри фразы: сегодня — «с 12:03», в другой день — «с 18 декабря, 12:03». */
export function formatSince(iso: string, now = new Date()): string {
  const date = new Date(iso);
  return isSameDay(date, now)
    ? format(date, "'с' HH:mm", { locale: ru })
    : format(date, "'с' d MMMM, HH:mm", { locale: ru });
}

/** Пояснение из частей: моменты времени — в поясе браузера, с предлогом, как во фразе. */
export function formatTextParts(parts: readonly TextPart[]): string {
  return parts
    .map((part) => {
      if (typeof part === 'string') return part;
      return 'at' in part ? formatWhen(part.at) : formatSince(part.since);
    })
    .join('');
}
