import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { appendAudit } from '../audit/audit-log.js';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB, MessageParseResult } from '../db/schema.generated.js';
import { receivedInfo, saveInfo } from '../exchange/executor-info.js';
import { applyInfo, type ExecutorInfo, type Verdict, VERDICT_LABELS } from '../rules/index.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';
import { TASK_RULES_COLUMNS, taskRulesFromRow } from '../tasks/task-row.js';
import { type LockedTask, versionAfter, writeDecision } from '../tasks/write-decision.js';
import {
  type IncomingMessage,
  type MessageBody,
  readIncomingMessage,
  storedBody,
} from './incoming-message.js';

/** Вид сведений в сообщении — для журнала и лога. */
const KIND_LABELS: Record<ExecutorInfo['kind'], string> = {
  receipt: 'квитанция',
  result: 'результат',
  rejection: 'отказ',
};

/** Итог разбора сообщения, отличный от «разобрано», — для журнала и лога. */
export const UNPARSED_LABELS: Record<Exclude<MessageParseResult, 'parsed'>, string> = {
  unparsed: 'не разобрано',
  unknown_key: 'незнакомый ключ операции',
};

/** Что стало с сообщением: для лога после фиксации. */
type Received =
  | {
      result: 'parsed';
      messageId: string;
      taskNumber: number;
      info: ExecutorInfo;
      verdict: Verdict;
    }
  | {
      result: Exclude<MessageParseResult, 'parsed'>;
      messageId: string;
      taskNumber: number | null;
    };

/**
 * Входящие сообщения исполнителя (ADR-0006, ADR-0018). Сообщение применяется сразу, одной
 * транзакцией: исходный вид, применение сведений по правилам ядра под блокировкой задания,
 * журнал. Неразобранное сообщение и сообщение с незнакомым ключом сохраняются как пришли,
 * задание они не меняют (ADR-0007).
 */
@Injectable()
export class ExecutorMessagesService {
  private readonly logger = new Logger('Обмен');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  /** Принимает тело сообщения как пришло. Возвращается после фиксации транзакции. */
  async receive(received: MessageBody): Promise<void> {
    const now = new Date();
    const message = readIncomingMessage(received);
    const body = storedBody(received);
    const outcome = await this.db
      .transaction()
      .execute((trx) =>
        message.parsed
          ? this.apply(trx, message, body, now)
          : this.keepUnparsed(trx, message.operationKey, 'unparsed', body, now),
      );
    this.log(message, outcome);
  }

  /** Разобранное сообщение: задание блокируется, сведения применяются по правилам ядра. */
  private async apply(
    trx: Kysely<DB>,
    message: Extract<IncomingMessage, { parsed: true }>,
    body: string,
    now: Date,
  ): Promise<Received> {
    const row = await trx
      .selectFrom('tasks')
      .select([...TASK_RULES_COLUMNS, 'number', 'operation_key', 'version'])
      .where('operation_key', '=', message.operationKey)
      .forUpdate()
      .executeTakeFirst();
    if (row === undefined) {
      return this.keepUnparsed(trx, message.operationKey, 'unknown_key', body, now);
    }
    const task: LockedTask = {
      number: row.number,
      operationKey: row.operation_key,
      version: row.version,
    };
    const { info } = message;

    const messageId = await this.store(trx, {
      body,
      operationKey: task.operationKey,
      taskNumber: task.number,
      parseResult: 'parsed',
      receivedAt: now,
    });
    // Повтор распознаётся по уже полученным сведениям: они прочитаны под блокировкой задания,
    // поэтому одновременная доставка одного сообщения применяет его один раз.
    const received = await receivedInfo(trx, task.number, info.seq);
    const decision = applyInfo(
      taskRulesFromRow(row),
      { info, source: 'message', received },
      { now, thresholds: this.settings.thresholds },
    );
    await saveInfo(trx, {
      taskNumber: task.number,
      origin: { source: 'message', messageId },
      info,
      raw: message.json,
      receivedAt: now,
      verdict: decision.verdict,
    });
    await appendAudit(trx, {
      at: now,
      actorId: null,
      action: 'message',
      object: 'task',
      taskNumber: task.number,
      taskVersion: versionAfter(task, decision),
      messageId,
      summary: `Сообщение № ${info.seq}: ${KIND_LABELS[info.kind]} — ${VERDICT_LABELS[decision.verdict]}`,
      details: { messageId, messageNumber: info.seq, kind: info.kind, verdict: decision.verdict },
    });
    await writeDecision(trx, task, decision, { now, actorId: null });
    return {
      result: 'parsed',
      messageId,
      taskNumber: task.number,
      info,
      verdict: decision.verdict,
    };
  }

  /**
   * Неразобранное сообщение или сообщение с незнакомым ключом: сохраняется как пришло, вместе
   * с ключом операции и заданием, если ключ нашёлся. Задание не меняется.
   */
  private async keepUnparsed(
    trx: Kysely<DB>,
    operationKey: string | null,
    parseResult: Exclude<MessageParseResult, 'parsed'>,
    body: string,
    now: Date,
  ): Promise<Received> {
    const task =
      operationKey === null
        ? undefined
        : await trx
            .selectFrom('tasks')
            .select('number')
            .where('operation_key', '=', operationKey)
            .executeTakeFirst();
    const taskNumber = task?.number ?? null;
    const messageId = await this.store(trx, {
      body,
      operationKey,
      taskNumber,
      parseResult,
      receivedAt: now,
    });
    await appendAudit(trx, {
      at: now,
      actorId: null,
      action: 'message',
      object: 'executor_message',
      taskNumber,
      messageId,
      summary: `Сообщение исполнителя: ${UNPARSED_LABELS[parseResult]}`,
      details: { messageId, operationKey, parseResult },
    });
    return { result: parseResult, messageId, taskNumber };
  }

  private async store(
    trx: Kysely<DB>,
    message: {
      body: string;
      operationKey: string | null;
      taskNumber: number | null;
      parseResult: MessageParseResult;
      receivedAt: Date;
    },
  ): Promise<string> {
    const row = await trx
      .insertInto('executor_messages')
      .values({
        source: 'message',
        received_at: message.receivedAt,
        // Исходный вид. NUL PostgreSQL не хранит — он заменяется знаком «�».
        body: message.body.replaceAll('\0', '\uFFFD'),
        operation_key: message.operationKey,
        task_number: message.taskNumber,
        parse_result: message.parseResult,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  private log(message: IncomingMessage, received: Received): void {
    const fields = {
      taskNumber: received.taskNumber,
      operationKey: message.operationKey,
      messageId: received.messageId,
    };
    if (received.result === 'parsed') {
      const { info, verdict } = received;
      this.logger.log(
        { ...fields, messageNumber: info.seq, kind: info.kind, verdict },
        `Сообщение: ${KIND_LABELS[info.kind]} — ${VERDICT_LABELS[verdict]}`,
      );
    } else {
      this.logger.warn(
        { ...fields, parseResult: received.result },
        `Сообщение: ${UNPARSED_LABELS[received.result]}`,
      );
    }
  }
}
