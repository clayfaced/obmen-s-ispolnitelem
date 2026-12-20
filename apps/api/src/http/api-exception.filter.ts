import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpException,
  Logger,
} from '@nestjs/common';
import type { ApiErrorBody, ApiErrorCode } from '@obmen/contracts';
import type { Response } from 'express';
import { ApiError } from './api-error.js';

/** Ответы NestJS и Express без {@link ApiError}: код и текст по статусу HTTP. */
const BY_STATUS: Record<number, { code: ApiErrorCode; message: string }> = {
  400: { code: 'validation_error', message: 'Неверный запрос' },
  401: { code: 'unauthorized', message: 'Войдите в систему' },
  403: { code: 'forbidden', message: 'Раздел недоступен для вашей роли' },
  404: { code: 'not_found', message: 'Не найдено' },
  413: { code: 'validation_error', message: 'Слишком большой запрос' },
  415: { code: 'unsupported_media_type', message: 'Нужен запрос в формате JSON' },
};

const INTERNAL: ApiErrorBody = { code: 'internal_error', message: 'Внутренняя ошибка сервера' };

/**
 * Любая ошибка обработки запроса уходит клиенту в едином формате `{ code, message, details? }`.
 * Непредвиденная ошибка — `500 internal_error` без подробностей; подробности — в лог.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const { status, body } = this.toResponse(exception);
    if (status >= 500) {
      this.logger.error({ err: exception }, 'Запрос завершился ошибкой');
    }
    response.status(status).json(body);
  }

  private toResponse(exception: unknown): { status: number; body: ApiErrorBody } {
    if (exception instanceof ApiError) {
      return { status: exception.getStatus(), body: exception.body };
    }
    const status = httpStatusOf(exception);
    if (status === undefined || status >= 500) {
      return { status: 500, body: INTERNAL };
    }
    const known = BY_STATUS[status] ?? { code: 'validation_error', message: 'Неверный запрос' };
    if (isBodyParseError(exception)) {
      return { status, body: { code: 'validation_error', message: 'Тело запроса — не JSON' } };
    }
    return { status, body: known };
  }
}

/** Статус из исключения NestJS или из ошибки промежуточного слоя Express (body-parser). */
function httpStatusOf(exception: unknown): number | undefined {
  if (exception instanceof HttpException) return exception.getStatus();
  if (typeof exception === 'object' && exception !== null && 'status' in exception) {
    const { status } = exception;
    if (typeof status === 'number' && status >= 400 && status <= 599) return status;
  }
  return undefined;
}

/** Ошибка разбора JSON в body-parser; NestJS заворачивает её в `HttpException` с `cause`. */
function isBodyParseError(exception: unknown): boolean {
  const cause = exception instanceof HttpException ? exception.cause : exception;
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'type' in cause &&
    cause.type === 'entity.parse.failed'
  );
}
