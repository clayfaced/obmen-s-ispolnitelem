import {
  type ArgumentsHost,
  BadRequestException,
  Catch,
  type ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request, Response } from 'express';

export type ContractErrorCode =
  | 'format_error'
  | 'unauthorized'
  | 'operation_not_found'
  | 'not_found'
  | 'unavailable'
  | 'internal_error';

/** Ошибка контракта: `{ error, message }` с кодом из описания контракта. */
export class ContractError extends HttpException {
  constructor(status: HttpStatus, error: ContractErrorCode, message: string) {
    super({ error, message }, status);
  }

  static format(message: string): ContractError {
    return new ContractError(HttpStatus.BAD_REQUEST, 'format_error', message);
  }
}

/**
 * Запрос остаётся без ответа: соединение рвётся. Так срабатывают сбои пульта «потеря ответа»
 * и задержка попытки, которую прервала остановка эмулятора.
 */
export class ConnectionDropped extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'ConnectionDropped';
  }
}

/** Пути контракта с исполнителем. Остальные ошибки оформляет NestJS. */
export const CONTRACT_PREFIX = '/v1/';

/**
 * Ошибки на путях контракта отдаются в форме контракта, в том числе тело, которое не разобрал
 * парсер JSON: NestJS превращает его ошибку в `BadRequestException` до контроллера.
 */
@Catch()
export class ContractExceptionFilter extends BaseExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('Контракт');

  override catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<Request>();
    if (!request.path.startsWith(CONTRACT_PREFIX)) {
      super.catch(exception, host);
      return;
    }
    if (exception instanceof ConnectionDropped) {
      this.logger.warn(
        { path: request.path, reason: exception.reason },
        'Соединение разорвано без ответа',
      );
      request.socket.destroy();
      return;
    }
    const response = http.getResponse<Response>();
    const { status, body } = this.toContract(exception);
    if (exception instanceof ContractError && status === HttpStatus.SERVICE_UNAVAILABLE) {
      this.logger.warn({ path: request.path, ...body }, 'Запрос отклонён: сбой «недоступность»');
    } else if (status >= 500) {
      this.logger.error({ err: exception, path: request.path }, 'Ошибка обработки запроса');
    } else if (status === 400 || status === 401) {
      this.logger.warn({ path: request.path, ...body }, 'Запрос отклонён');
    } else {
      // «Такой операции нет» — обычный ответ на запрос состояния, а не сбой.
      this.logger.log({ path: request.path, ...body }, 'Запрос отклонён');
    }
    response.status(status).json(body);
  }

  private toContract(exception: unknown): { status: number; body: object } {
    if (exception instanceof ContractError) {
      return { status: exception.getStatus(), body: exception.getResponse() as object };
    }
    if (exception instanceof BadRequestException) {
      return {
        status: HttpStatus.BAD_REQUEST,
        body: { error: 'format_error', message: 'Запрос не разобран: тело не является JSON' },
      };
    }
    if (exception instanceof HttpException && exception.getStatus() === 404) {
      return {
        status: HttpStatus.NOT_FOUND,
        body: { error: 'not_found', message: 'Такого адреса в контракте нет' },
      };
    }
    return {
      status: HttpStatus.INTERNAL_SERVER_ERROR,
      body: { error: 'internal_error', message: 'Внутренняя ошибка исполнителя' },
    };
  }
}
