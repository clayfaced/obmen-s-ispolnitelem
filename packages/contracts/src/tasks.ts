import { z } from 'zod';

/** Пять статусов задания (ADR-0004). Порядок — порядок сортировки, как у enum в БД. */
export const TASK_STATUSES = ['sending', 'accepted', 'done', 'rejected', 'closed'] as const;
export const taskStatusSchema = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof taskStatusSchema>;

/** Названия статусов для фильтров интерфейса; те же, что отдаёт API в `statusLabel`. */
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  sending: 'Передаётся',
  accepted: 'Принято исполнителем',
  done: 'Выполнено',
  rejected: 'Отклонено',
  closed: 'Закрыто без подтверждения',
};

/** Наибольшее значение столбца `integer` PostgreSQL: номер учётной записи, версия карточки. */
export const MAX_INTEGER_COLUMN = 2_147_483_647;

/** Наибольший номер задания: столбец `integer`. */
export const MAX_TASK_NUMBER = MAX_INTEGER_COLUMN;

/** Момент времени в ответах API: ISO 8601 в UTC. Интерфейс показывает его в поясе браузера. */
export const isoDateTimeSchema = z.iso.datetime({ offset: true });

/** Назначение платежа: не длиннее этого числа символов после обрезки пробелов (ADR-0015). */
export const PURPOSE_MAX_LENGTH = 210;

/** Назначение: от 1 до {@link PURPOSE_MAX_LENGTH} символов после обрезки пробелов. */
export const purposeSchema = z
  .string({ error: 'Введите назначение' })
  .trim()
  .min(1, 'Введите назначение')
  .max(PURPOSE_MAX_LENGTH, `Назначение не длиннее ${PURPOSE_MAX_LENGTH} символов`);

/** Сумма в API: целые копейки больше нуля. */
export const amountKopecksSchema = z
  .number({ error: 'Введите сумму' })
  .positive({ error: 'Сумма должна быть больше нуля', abort: true })
  .max(Number.MAX_SAFE_INTEGER, { error: 'Сумма слишком большая', abort: true })
  .int('Сумма — целое число копеек');

const RUBLES_PATTERN = /^(\d+)(?:[.,](\d{1,2}))?$/;

/**
 * Сумма в рублях, как её вводит человек («1 234,56», «1234.5», «100»), в копейках.
 * Пробелы между разрядами допустимы. Больше двух знаков после запятой — `null`, как и не число.
 * Считается строками, без деления дробей: 0,29 ₽ — ровно 29 копеек.
 */
export function rublesToKopecks(text: string): number | null {
  const match = RUBLES_PATTERN.exec(text.replace(/[\s\u00a0\u202f]/g, ''));
  if (match === null) return null;
  const [, rubles = '', kopecks = ''] = match;
  return Number(rubles) * 100 + Number(kopecks.padEnd(2, '0'));
}

/** Поле суммы в форме: рубли с копейками строкой → копейки по правилам {@link amountKopecksSchema}. */
export const amountRublesSchema = z
  .string()
  .transform((text, ctx) => {
    if (text.trim() === '') {
      ctx.addIssue({ code: 'custom', message: 'Введите сумму' });
      return z.NEVER;
    }
    const kopecks = rublesToKopecks(text);
    if (kopecks === null) {
      ctx.addIssue({
        code: 'custom',
        message: 'Введите сумму числом, не больше двух знаков после запятой',
      });
      return z.NEVER;
    }
    return kopecks;
  })
  .pipe(amountKopecksSchema);
