import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  QueueRecordResolution,
  QueueRecordResolveRequest,
  ValidationErrorDetails,
} from '@obmen/contracts';
import { appendAudit } from '../audit/audit-log.js';
import { QUEUE_RECORD_RESOLVED_SUMMARIES } from '../audit/exchange-texts.js';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import { ApiError } from '../http/api-error.js';
import type { QueueRecordKind } from '../rules/index.js';
import { OperatorTaskActionsService } from './operator-task-actions.service.js';
import {
  lockOpenRecord,
  markRecordResolved,
  readResolvedRecord,
} from './queue-record-resolution.js';

/** Текст `400`, если у записи на задании нет версии карточки: тот же, что у схемы версии. */
const VERSION_REQUIRED = 'Версия карточки — целое число от 1';

/**
 * Записи очереди — причины, которые снимает только оператор (ADR-0016): «Противоречивые
 * сведения», «Сведения после закрытия», «Расхождение по сверке». Разбор с комментарием
 * снимает запись из очереди и остаётся в истории (ADR-0014).
 */
@Injectable()
export class QueueRecordsService {
  private readonly logger = new Logger('Очередь оператора');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly actions: OperatorTaskActionsService,
  ) {}

  /**
   * «Отметить разобранным». Запись на задании — действие над заданием общим порядком
   * (`404` → `409 task_changed` → `422 action_unavailable`), ответ несёт новую карточку. Запись
   * без задания (расхождение по операции, которой у нас нет) разбирается под блокировкой
   * самой записи, карточки в ответе нет.
   */
  async resolve(
    id: string,
    operatorId: number,
    { version, comment }: QueueRecordResolveRequest,
  ): Promise<QueueRecordResolution> {
    const found = await this.db
      .selectFrom('queue_records')
      .select(['id', 'kind', 'task_number', 'summary', 'reconciliation_run_id'])
      .where('id', '=', id)
      .executeTakeFirst();
    if (found === undefined) throw ApiError.notFound('Запись очереди не найдена');

    let card: QueueRecordResolution['card'] = null;
    if (found.task_number === null) {
      await this.resolveWithoutTask(found, operatorId, comment);
    } else {
      if (version === undefined) {
        const details: ValidationErrorDetails = {
          issues: [{ path: ['version'], message: VERSION_REQUIRED }],
        };
        throw new ApiError(400, 'validation_error', VERSION_REQUIRED, details);
      }
      card = await this.actions.resolveRecord(
        {
          id,
          kind: found.kind,
          taskNumber: found.task_number,
          summary: found.summary,
          reconciliationRunId: found.reconciliation_run_id,
        },
        { operatorId, version },
        comment,
      );
    }

    // Разбор не меняется: запись читается после транзакции.
    const record = await readResolvedRecord(this.db, id);
    this.logger.log(
      { queueRecordId: id, kind: record.kind, taskNumber: record.taskNumber, operatorId },
      'Запись очереди отмечена разобранной',
    );
    return { record, card };
  }

  private async resolveWithoutTask(
    {
      id,
      kind,
      summary,
      reconciliation_run_id: reconciliationRunId,
    }: { id: string; kind: QueueRecordKind; summary: string; reconciliation_run_id: string | null },
    operatorId: number,
    comment: string,
  ): Promise<void> {
    const now = new Date();
    await this.db.transaction().execute(async (trx) => {
      await lockOpenRecord(trx, id);
      await markRecordResolved(trx, id, { operatorId, at: now, comment });
      await appendAudit(trx, {
        at: now,
        actorId: operatorId,
        action: 'resolved',
        object: 'queue_record',
        queueRecordId: id,
        reconciliationRunId,
        summary: QUEUE_RECORD_RESOLVED_SUMMARIES[kind],
        reason: comment,
        details: { queueRecordId: id, kind, recordSummary: summary },
      });
    });
  }
}
