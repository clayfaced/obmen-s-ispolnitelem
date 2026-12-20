import { Param, type PipeTransform } from '@nestjs/common';
import { rowIdParamSchema } from '@obmen/contracts';
import { ApiError } from './api-error.js';

/**
 * Идентификатор строки из адреса по схеме контрактов (ADR-0025). Не идентификатор — такой
 * строки нет: `404` со своим текстом, а не `400`.
 */
class RowIdPipe implements PipeTransform<unknown, string> {
  constructor(private readonly notFound: string) {}

  transform(value: unknown): string {
    const parsed = rowIdParamSchema.safeParse(value);
    if (!parsed.success) throw ApiError.notFound(this.notFound);
    return parsed.data;
  }
}

/** Идентификатор из адреса `…/:id`: `@RowIdParam('Запись очереди не найдена') id: string`. */
export const RowIdParam = (notFound: string) => Param('id', new RowIdPipe(notFound));
