import { HttpException } from '@nestjs/common';
import type { ApiErrorBody, ApiErrorCode } from '@obmen/contracts';

/**
 * Ошибка API в едином формате `{ code, message, details? }`. Обработчики бросают её,
 * глобальный фильтр {@link ApiExceptionFilter} отдаёт тело как есть.
 * `message` — по-русски, для человека; `code` — для программы.
 */
export class ApiError extends HttpException {
  constructor(
    status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message, status);
    this.name = 'ApiError';
  }

  get body(): ApiErrorBody {
    return {
      code: this.code,
      message: this.message,
      ...(this.details === undefined ? {} : { details: this.details }),
    };
  }

  static unauthorized(): ApiError {
    return new ApiError(401, 'unauthorized', 'Войдите в систему');
  }

  static forbidden(): ApiError {
    return new ApiError(403, 'forbidden', 'Раздел недоступен для вашей роли');
  }

  static notFound(message = 'Не найдено'): ApiError {
    return new ApiError(404, 'not_found', message);
  }
}
