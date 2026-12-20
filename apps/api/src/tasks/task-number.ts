import { Param, type PipeTransform } from '@nestjs/common';
import { taskNumberParamSchema } from '@obmen/contracts';
import { ApiError } from '../http/api-error.js';

/**
 * Номер задания из адреса карточки по схеме контрактов (ADR-0025). Не номер — такого задания
 * нет: `404`, а не `400`.
 */
class TaskNumberPipe implements PipeTransform<unknown, number> {
  transform(value: unknown): number {
    const parsed = taskNumberParamSchema.safeParse(value);
    if (!parsed.success) throw ApiError.notFound('Задание не найдено');
    return parsed.data;
  }
}

/** Номер задания из адреса `…/tasks/:number`: `@TaskNumberParam() number: number`. */
export const TaskNumberParam = () => Param('number', new TaskNumberPipe());

/** Номер задания из строки поиска: «1024», «№ 1024», «№1024». Не номер — `null`. */
export function taskNumberIn(q: string): number | null {
  const parsed = taskNumberParamSchema.safeParse(/^№?\s*(\d+)$/.exec(q)?.[1]);
  return parsed.success ? parsed.data : null;
}
