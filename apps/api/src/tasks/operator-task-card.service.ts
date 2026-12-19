import { Inject, Injectable } from '@nestjs/common';
import type { OperatorTaskCard } from '@obmen/contracts';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import { ApiError } from '../http/api-error.js';
import {
  dueAction,
  INFO_SOURCE_LABELS,
  OPERATOR_ACTION_LABELS,
  operatorActions,
  QUEUE_REASON_LABELS,
  STATUS_LABELS,
  TECH_STATE_LABELS,
} from '../rules/index.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';
import { loadExchangeJournal } from './exchange-journal.js';
import { TASK_RULES_COLUMNS, taskRulesFromRow } from './task-row.js';

/**
 * Карточка задания для оператора (ADR-0002, ADR-0014, ADR-0016): содержание только для чтения,
 * статус и техническое состояние, что система сделает сама, действия с причинами недоступности
 * от ядра правил, открытые записи очереди и журнал обмена.
 */
@Injectable()
export class OperatorTaskCardService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  /** Карточка задания; несуществующее — `404`. */
  async card(number: number, now = new Date()): Promise<OperatorTaskCard> {
    // Один снимок: версия карточки, записи очереди и журнал согласованы между собой.
    const snapshot = await this.db
      .transaction()
      .setIsolationLevel('repeatable read')
      .setAccessMode('read only')
      .execute(async (trx) => {
        const row = await trx
          .selectFrom('tasks')
          .innerJoin('recipients', 'recipients.id', 'tasks.recipient_id')
          .innerJoin('users as initiator', 'initiator.id', 'tasks.initiator_id')
          .leftJoin('users as closer', 'closer.id', 'tasks.closed_by')
          .select([
            'tasks.number',
            'tasks.operation_key',
            'tasks.version',
            'tasks.created_at',
            'tasks.updated_at',
            'tasks.amount_kopecks',
            'tasks.purpose',
            'tasks.separate_task',
            'tasks.replaces_number',
            'tasks.status',
            'tasks.tech_state',
            'tasks.lease_expires_at',
            'initiator.id as initiator_id',
            'initiator.display_name as initiator_name',
            'recipients.id as recipient_id',
            'recipients.code as recipient_code',
            'recipients.name as recipient_name',
            'closer.id as closer_id',
            'closer.display_name as closer_name',
            ...TASK_RULES_COLUMNS.map((column) => `tasks.${column}` as const),
          ])
          .where('tasks.number', '=', number)
          .executeTakeFirst();
        if (row === undefined) return undefined;

        const replacedBy = await trx
          .selectFrom('tasks')
          .select('number')
          .where('replaces_number', '=', number)
          .executeTakeFirst();
        const queueRecords = await trx
          .selectFrom('queue_records')
          .select(['id', 'kind', 'critical', 'description', 'created_at'])
          .where('task_number', '=', number)
          .where('resolved_at', 'is', null)
          .orderBy('created_at')
          .orderBy('id')
          .execute();
        const journal = await loadExchangeJournal(trx, number);
        return { row, replacedBy, queueRecords, journal };
      });
    if (snapshot === undefined) throw ApiError.notFound('Задание не найдено');

    const { row, replacedBy, queueRecords, journal } = snapshot;
    const rules = taskRulesFromRow(row);
    const due = dueAction(rules);
    const actions = operatorActions(rules, { hasOpenQueueRecords: queueRecords.length > 0 });

    return {
      number: row.number,
      operationKey: row.operation_key,
      version: row.version,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      initiator: { id: row.initiator_id, name: row.initiator_name },
      recipient: { id: row.recipient_id, code: row.recipient_code, name: row.recipient_name },
      amountKopecks: Number(row.amount_kopecks),
      purpose: row.purpose,
      separateTask: row.separate_task,
      replacesNumber: row.replaces_number,
      replacedByNumber: replacedBy?.number ?? null,

      status: row.status,
      statusLabel: STATUS_LABELS[row.status],
      techState: row.tech_state,
      techStateLabel: TECH_STATE_LABELS[row.tech_state],
      techStateSince: rules.techStateSince.toISOString(),

      nextAction:
        due !== null && rules.nextActionAt !== null
          ? { kind: due, at: rules.nextActionAt.toISOString() }
          : null,
      exchangeInProgress:
        row.lease_expires_at !== null && row.lease_expires_at.getTime() > now.getTime(),
      failingSince: rules.failingSince?.toISOString() ?? null,
      notFoundFinalAt: rules.notFoundFinalAt?.toISOString() ?? null,

      receiptAt: rules.receiptAt?.toISOString() ?? null,
      infoSource: rules.infoSource,
      infoSourceLabel: rules.infoSource === null ? null : INFO_SOURCE_LABELS[rules.infoSource],
      result:
        rules.infoKind === 'result' && rules.paymentDocument !== null && rules.executedAt !== null
          ? { paymentDocument: rules.paymentDocument, executedAt: rules.executedAt.toISOString() }
          : null,
      rejection:
        rules.infoKind === 'rejection'
          ? { code: rules.rejectionCode ?? '', text: rules.rejectionText ?? '' }
          : null,
      closure:
        rules.closed && rules.closedAt !== null
          ? {
              closedAt: rules.closedAt.toISOString(),
              reason: rules.closeReason ?? '',
              closedBy:
                row.closer_id === null ? null : { id: row.closer_id, name: row.closer_name ?? '' },
            }
          : null,

      actions: actions.map((availability) => ({
        ...availability,
        label: OPERATOR_ACTION_LABELS[availability.action],
      })),
      queueRecords: queueRecords.map((record) => ({
        id: record.id,
        kind: record.kind,
        kindLabel: QUEUE_REASON_LABELS[record.kind],
        critical: record.critical,
        description: record.description,
        createdAt: record.created_at.toISOString(),
      })),
      journal,
    };
  }
}
