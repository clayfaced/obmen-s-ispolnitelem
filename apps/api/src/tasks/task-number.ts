import { MAX_TASK_NUMBER } from '@obmen/contracts';
import { ApiError } from '../http/api-error.js';

/** Номер задания из адреса карточки. Не номер — такого задания нет: `404`, а не `400`. */
export function parseTaskNumber(text: string): number {
  const number = /^[1-9]\d{0,9}$/.test(text) ? Number(text) : NaN;
  if (!(number <= MAX_TASK_NUMBER)) throw ApiError.notFound('Задание не найдено');
  return number;
}

/** Номер задания из строки поиска: «1024», «№ 1024», «№1024». Не номер — `null`. */
export function taskNumberIn(q: string): number | null {
  const digits = /^№?\s*(\d{1,10})$/.exec(q)?.[1];
  if (digits === undefined) return null;
  const number = Number(digits);
  return number >= 1 && number <= MAX_TASK_NUMBER ? number : null;
}
