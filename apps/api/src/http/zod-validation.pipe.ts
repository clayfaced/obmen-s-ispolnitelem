import { Body, type PipeTransform, Query } from '@nestjs/common';
import type { ValidationErrorDetails } from '@obmen/contracts';
import type { z } from 'zod';
import { ApiError } from './api-error.js';

/**
 * Проверяет значение схемой zod из пакета контрактов (ADR-0025) и отдаёт разобранное значение.
 * Не прошло — `400 validation_error`: в `message` тексты ошибок, в `details.issues` — поля.
 */
export class ZodValidationPipe<Schema extends z.ZodType> implements PipeTransform<
  unknown,
  z.output<Schema>
> {
  constructor(private readonly schema: Schema) {}

  transform(value: unknown): z.output<Schema> {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    const details: ValidationErrorDetails = {
      issues: result.error.issues.map((issue) => ({
        path: issue.path.map((key) => (typeof key === 'symbol' ? String(key) : key)),
        message: issue.message,
      })),
    };
    const message = [...new Set(details.issues.map((issue) => issue.message))].join('; ');
    throw new ApiError(400, 'validation_error', message, details);
  }
}

/** Тело запроса, проверенное схемой: `@ZodBody(schema) body: z.output<typeof schema>`. */
export const ZodBody = (schema: z.ZodType) => Body(new ZodValidationPipe(schema));

/** Параметры адреса, проверенные схемой: `@ZodQuery(schema) query: z.output<typeof schema>`. */
export const ZodQuery = (schema: z.ZodType) => Query(new ZodValidationPipe(schema));
