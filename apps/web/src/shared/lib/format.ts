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

/** Дата и время в списке, коротко и в поясе браузера: «19 дек. 2026, 12:03». */
export function formatShortDateTime(iso: string): string {
  return format(new Date(iso), 'd MMM yyyy, HH:mm', { locale: ru });
}

/** Время события обмена с секундами: «19 дек. 2026, 12:03:15». */
export function formatPreciseDateTime(iso: string): string {
  return format(new Date(iso), 'd MMM yyyy, HH:mm:ss', { locale: ru });
}

/**
 * «Когда» внутри фразы: сегодня — «в 12:03», в другой день — «18 декабря в 12:03». С `precise` —
 * с секундами («в 12:03:15»): там, где счёт идёт на секунды, например срок следующей попытки.
 */
export function formatWhen(iso: string, now = new Date(), precise = false): string {
  const date = new Date(iso);
  const time = precise ? 'HH:mm:ss' : 'HH:mm';
  return isSameDay(date, now)
    ? format(date, `'в' ${time}`, { locale: ru })
    : format(date, `d MMMM 'в' ${time}`, { locale: ru });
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

/** Время события в журнале: сегодня — «12:03:15», раньше — «18 дек., 12:03:15». */
export function formatEventTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (isSameDay(date, now)) return format(date, 'HH:mm:ss', { locale: ru });
  if (date.getFullYear() === now.getFullYear()) {
    return format(date, 'd MMM, HH:mm:ss', { locale: ru });
  }
  return format(date, 'd MMM yyyy, HH:mm:ss', { locale: ru });
}

/** Сколько прошло с момента: «меньше минуты», «12 мин», «4 ч 12 мин», «2 д 3 ч». */
export function formatDuration(since: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  if (minutes < 1) return 'меньше минуты';
  if (minutes < 60) return `${minutes} мин`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 === 0 ? `${hours} ч` : `${hours} ч ${minutes % 60} мин`;
  const days = Math.floor(hours / 24);
  return hours % 24 === 0 ? `${days} д` : `${days} д ${hours % 24} ч`;
}

/**
 * Причина исполнителя внутри нашей фразы — со строчной буквы, как в текстах API (F52):
 * «отказ — получатель заблокирован». Аббревиатура в начале (две заглавные) — как есть.
 */
export function inPhrase(text: string): string {
  const [first, second] = text;
  if (first === undefined) return text;
  if (second !== undefined && second !== second.toLowerCase()) return text;
  return first.toLowerCase() + text.slice(1);
}

/** Автор автоматических записей журнала (ADR-0014). */
export const SYSTEM_ACTOR = 'Система';

/** Автор записи журнала: имя пользователя, у автоматических записей — «Система». */
export function actorName(actor: { name: string } | null): string {
  return actor?.name ?? SYSTEM_ACTOR;
}
