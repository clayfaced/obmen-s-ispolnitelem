import { Inject, Injectable, Logger } from '@nestjs/common';
import type {
  AlreadyResolvedDetails,
  SessionUser,
  UnparsedMessage,
  UnparsedMessageList,
  UnparsedMessageListQuery,
} from '@obmen/contracts';
import type { Kysely } from 'kysely';
import { appendAudit } from '../audit/audit-log.js';
import {
  UNPARSED_LABELS,
  UNPARSED_SOURCE_LABELS,
  unparsedResolvedSummary,
} from '../audit/exchange-texts.js';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB } from '../db/schema.generated.js';
import { ApiError } from '../http/api-error.js';
import { alreadyResolvedRefusal } from '../rules/index.js';
import { pageOf } from '../tasks/task-list-query.js';

/**
 * Неразобранные сообщения (ADR-0007, ADR-0014, ADR-0018): входящие сообщения, ответы на попытку
 * и на запрос состояния, которые приложение не смогло разобрать или ключа которых у нас нет.
 * Оператор видит их как пришли и отмечает разобранными с комментарием. Задание разбор не меняет.
 */
@Injectable()
export class UnparsedMessagesService {
  private readonly logger = new Logger('Неразобранные сообщения');

  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** Страница по фильтру, новые первыми, и число всех строк фильтра — одним снимком. */
  list(query: UnparsedMessageListQuery): Promise<UnparsedMessageList> {
    const page = pageOf(query);
    return this.db
      .transaction()
      .setIsolationLevel('repeatable read')
      .setAccessMode('read only')
      .execute(async (trx) => {
        const filtered = selectUnparsed(trx)
          .$if(query.state === 'unresolved', (qb) => qb.where('m.resolved_at', 'is', null))
          .$if(query.state === 'resolved', (qb) => qb.where('m.resolved_at', 'is not', null));
        const rows = await filtered
          .orderBy('m.received_at', 'desc')
          .orderBy('m.id', 'desc')
          .limit(page.limit)
          .offset(page.offset)
          .execute();
        const { total } = await filtered
          .clearSelect()
          .select((eb) => eb.fn.countAll<string>().as('total'))
          .executeTakeFirstOrThrow();
        return {
          items: rows.map(toUnparsedMessage),
          total: Number(total),
          page: query.page,
          size: query.size,
        };
      });
  }

  /**
   * «Отметить разобранным»: разбор и запись журнала — одна транзакция под блокировкой сообщения,
   * поэтому из двух одновременных отметок проходит одна. Уже разобранное — `422` с разбором,
   * разобранное приложением и несуществующее — `404`.
   */
  async resolve(id: string, operator: SessionUser, comment: string): Promise<UnparsedMessage> {
    const now = new Date();
    const resolved = await this.db.transaction().execute(async (trx) => {
      const locked = await trx
        .selectFrom('executor_messages')
        .select(['id', 'source', 'parse_result', 'operation_key', 'task_number', 'resolved_at'])
        .where('id', '=', id)
        .where('parse_result', '<>', 'parsed')
        .forUpdate()
        .executeTakeFirst();
      if (locked === undefined) throw ApiError.notFound('Неразобранное сообщение не найдено');
      if (locked.resolved_at !== null) {
        const message = await readUnparsed(trx, id);
        const details: AlreadyResolvedDetails = { message };
        throw new ApiError(
          422,
          'action_unavailable',
          alreadyResolvedRefusal(message.resolution?.by.name ?? 'другой оператор'),
          details,
        );
      }

      await trx
        .updateTable('executor_messages')
        .set({ resolved_by: operator.id, resolved_at: now, resolution_comment: comment })
        .where('id', '=', id)
        .execute();
      await appendAudit(trx, {
        at: now,
        actorId: operator.id,
        action: 'resolved',
        object: 'executor_message',
        taskNumber: locked.task_number,
        messageId: id,
        summary: unparsedResolvedSummary(locked.source),
        reason: comment,
        details: {
          messageId: id,
          source: locked.source,
          parseResult: locked.parse_result,
          operationKey: locked.operation_key,
        },
      });
      return readUnparsed(trx, id);
    });

    this.logger.log(
      {
        messageId: id,
        source: resolved.source,
        taskNumber: resolved.taskNumber,
        operatorId: operator.id,
      },
      'Неразобранное сообщение отмечено разобранным',
    );
    return resolved;
  }
}

/** Сообщения, которые приложение не разобрало, с тем, кто их разобрал. */
function selectUnparsed(db: Kysely<DB>) {
  return db
    .selectFrom('executor_messages as m')
    .leftJoin('users as u', 'u.id', 'm.resolved_by')
    .where('m.parse_result', '<>', 'parsed')
    .select([
      'm.id',
      'm.received_at',
      'm.source',
      'm.parse_result',
      'm.body',
      'm.operation_key',
      'm.task_number',
      'm.resolved_at',
      'm.resolution_comment',
      'u.id as resolver_id',
      'u.display_name as resolver_name',
    ]);
}

async function readUnparsed(db: Kysely<DB>, id: string): Promise<UnparsedMessage> {
  return toUnparsedMessage(
    await selectUnparsed(db).where('m.id', '=', id).executeTakeFirstOrThrow(),
  );
}

type UnparsedRow = Awaited<
  ReturnType<ReturnType<typeof selectUnparsed>['executeTakeFirstOrThrow']>
>;

function toUnparsedMessage(row: UnparsedRow): UnparsedMessage {
  // Строки отобраны условием `parse_result <> 'parsed'`.
  const parseResult = row.parse_result as Exclude<UnparsedRow['parse_result'], 'parsed'>;
  return {
    id: row.id,
    receivedAt: row.received_at.toISOString(),
    source: row.source,
    sourceLabel: UNPARSED_SOURCE_LABELS[row.source],
    parseResult,
    parseResultLabel: UNPARSED_LABELS[parseResult],
    body: row.body,
    operationKey: row.operation_key,
    taskNumber: row.task_number,
    resolution:
      row.resolved_at === null || row.resolver_id === null
        ? null
        : {
            by: { id: row.resolver_id, name: row.resolver_name ?? '' },
            at: row.resolved_at.toISOString(),
            comment: row.resolution_comment ?? '',
          },
  };
}
