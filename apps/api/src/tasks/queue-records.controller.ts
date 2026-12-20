import { Controller, HttpCode, Post } from '@nestjs/common';
import {
  type QueueRecordResolution,
  type QueueRecordResolveRequest,
  queueRecordResolveRequestSchema,
  type SessionUser,
} from '@obmen/contracts';
import { CurrentUser, ForRole } from '../auth/access.js';
import { RowIdParam } from '../http/row-id-param.js';
import { ZodBody } from '../http/zod-validation.pipe.js';
import { QueueRecordsService } from './queue-records.service.js';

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
    @RowIdParam('Запись очереди не найдена') id: string,
    @ZodBody(queueRecordResolveRequestSchema) body: QueueRecordResolveRequest,
    @CurrentUser() operator: SessionUser,
  ): Promise<QueueRecordResolution> {
    return this.records.resolve(id, operator.id, body);
  }
}
