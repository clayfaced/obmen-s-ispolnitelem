import { Controller, HttpCode, Param, type PipeTransform, Post } from '@nestjs/common';
import {
  type QueueRecordResolution,
  type QueueRecordResolveRequest,
  queueRecordResolveRequestSchema,
  type SessionUser,
} from '@obmen/contracts';
import { CurrentUser, ForRole } from '../auth/access.js';
import { ApiError } from '../http/api-error.js';
import { ZodBody } from '../http/zod-validation.pipe.js';
import { QueueRecordsService } from './queue-records.service.js';

/** Идентификатор записи очереди из адреса: `bigint` строкой. Не идентификатор — такой записи нет. */
class QueueRecordIdPipe implements PipeTransform<unknown, string> {
  transform(value: unknown): string {
    if (typeof value !== 'string' || !/^[1-9]\d{0,17}$/.test(value)) {
      throw ApiError.notFound('Запись очереди не найдена');
    }
    return value;
  }
}

/** Записи очереди оператора: «Отметить разобранным» с обязательным комментарием. */
@Controller('operator/queue-records')
@ForRole('operator')
export class QueueRecordsController {
  constructor(private readonly records: QueueRecordsService) {}

  /**
   * «Отметить разобранным». У записи на задании в теле версия карточки, ответ — запись с разбором
   * и новая карточка задания.
   */
  @Post(':id/resolve')
  @HttpCode(200)
  resolve(
    @Param('id', new QueueRecordIdPipe()) id: string,
    @ZodBody(queueRecordResolveRequestSchema) body: QueueRecordResolveRequest,
    @CurrentUser() operator: SessionUser,
  ): Promise<QueueRecordResolution> {
    return this.records.resolve(id, operator.id, body);
  }
}
