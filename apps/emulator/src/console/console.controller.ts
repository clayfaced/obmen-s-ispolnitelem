import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Logger,
  NotFoundException,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { type Kysely, type Selectable, type SelectQueryBuilder, sql } from 'kysely';
import { describeIssues } from '../contract/attempt-request.js';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB, OutgoingMessagesTable, ReceivedAttemptsTable } from '../db/schema.js';
import { type OperationRow, rejectionOf, resultOf } from '../operations/operation-view.js';
import type { ExecutorRules } from '../operations/rules.js';
import { RulesService } from '../operations/rules.service.js';
import { SETTINGS } from '../settings/settings.module.js';
import type { Settings } from '../settings/settings.js';
import { ImportRequest, type ImportResult, importOperations } from './operation-import.js';

/**
 * API пульта эмулятора — для пульта, автотестов и демо-сценариев. Входа нет:
 * пульт не относится к ролям приложения (ADR-0010).
 */
@Controller('console/api')
export class ConsoleController {
  private readonly logger = new Logger('Пульт');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly emulatorSettings: Settings,
    private readonly rules: RulesService,
  ) {}

  /**
   * Полученные операции, новые сверху, со счётчиком исполнений. Список и общее число читаются
   * одним снимком: на пульт опираются проверки и демо-сценарии.
   */
  @Get('operations')
  operations(
    @Query('limit', new DefaultValuePipe(100), ParseIntPipe) limit: number,
    @Query('key') key?: unknown,
  ): Promise<{ total: number; items: ConsoleOperation[] }> {
    // Поиск по части ключа операции: проверяющий находит операцию своего задания среди тысяч.
    // В ключе только шестнадцатеричные цифры и дефисы — с другими знаками совпадений нет.
    const search = (typeof key === 'string' ? key : '').trim().toLowerCase();
    if (!/^[0-9a-f-]*$/.test(search)) return Promise.resolve({ total: 0, items: [] });
    const matching = (query: SelectQueryBuilder<DB, 'operations', object>) =>
      search === '' ? query : query.where(sql<string>`operation_key::text`, 'like', `%${search}%`);
    return this.snapshot(async (trx) => {
      const rows = await matching(trx.selectFrom('operations'))
        .selectAll()
        .orderBy('registered_at', 'desc')
        .orderBy('operation_key')
        .limit(Math.min(Math.max(limit, 1), 1_000))
        .execute();
      const total = await matching(trx.selectFrom('operations'))
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .executeTakeFirstOrThrow();
      return { total: Number(total.count), items: rows.map(toConsoleOperation) };
    });
  }

  /** Одна операция с исходящими сообщениями и полученными попытками — одним снимком. */
  @Get('operations/:operationKey')
  operation(
    @Param('operationKey', new ParseUUIDPipe()) operationKey: string,
  ): Promise<ConsoleOperationDetails> {
    return this.snapshot(async (trx) => {
      const row = await trx
        .selectFrom('operations')
        .selectAll()
        .where('operation_key', '=', operationKey)
        .executeTakeFirst();
      if (!row) throw new NotFoundException('Такой операции нет');
      const messages = await trx
        .selectFrom('outgoing_messages')
        .selectAll()
        .where('operation_key', '=', operationKey)
        .orderBy('id')
        .execute();
      const attempts = await trx
        .selectFrom('received_attempts')
        .selectAll()
        .where('operation_key', '=', operationKey)
        .orderBy('id')
        .execute();
      return {
        ...toConsoleOperation(row),
        messages: messages.map(toConsoleMessage),
        attempts: attempts.map(toConsoleAttempt),
      };
    });
  }

  /**
   * Импорт операций для демо-данных приложения (ADR-0019), до 1000 за запрос. Идемпотентен
   * по ключу операции: известные ключи пропускаются. Несогласованный запрос отвергается целиком.
   */
  @Post('operations/import')
  @HttpCode(200)
  importOperations(@Body() body: unknown): Promise<ImportResult> {
    const request = ImportRequest.safeParse(body);
    if (!request.success) {
      throw new BadRequestException(`Импорт не принят: ${describeIssues(request.error)}`);
    }
    return importOperations(this.db, request.data.operations);
  }

  /**
   * Сброс состояния для проверок: операции, журнал попыток, исходящие сообщения и сбои.
   * Правила остаются, номера платёжных документов не начинаются заново. Только если сброс
   * разрешён настройкой `CONSOLE_RESET_ENABLED`.
   */
  @Post('reset')
  @HttpCode(204)
  async reset(): Promise<void> {
    if (!this.emulatorSettings.consoleResetEnabled) {
      throw new ForbiddenException(
        'Сброс состояния не разрешён: его включает настройка CONSOLE_RESET_ENABLED=true',
      );
    }
    await sql`TRUNCATE outgoing_messages, received_attempts, faults, operations`.execute(this.db);
    this.logger.warn('Состояние эмулятора сброшено');
  }

  /** Правила исполнителя, которые действуют сейчас. */
  @Get('settings')
  settings(): Promise<ExecutorRules> {
    return this.rules.read();
  }

  /** Несколько чтений, согласованных между собой: одна транзакция REPEATABLE READ только для чтения. */
  private snapshot<T>(read: (trx: Kysely<DB>) => Promise<T>): Promise<T> {
    return this.db
      .transaction()
      .setIsolationLevel('repeatable read')
      .setAccessMode('read only')
      .execute(read);
  }
}

export interface ConsoleOperation {
  operationKey: string;
  registeredAt: string;
  state: string;
  executionCount: number;
  executeAt: string | null;
  lastMessageNumber: number;
  recipient: { code: string; name: string };
  amountKopecks: number;
  purpose: string;
  result: { paymentDocumentNumber: string; executedAt: string } | null;
  rejection: { code: string; message: string } | null;
}

export interface ConsoleOperationDetails extends ConsoleOperation {
  messages: ReturnType<typeof toConsoleMessage>[];
  attempts: ReturnType<typeof toConsoleAttempt>[];
}

function toConsoleOperation(row: OperationRow): ConsoleOperation {
  return {
    operationKey: row.operation_key,
    registeredAt: row.registered_at.toISOString(),
    state: row.state,
    executionCount: row.execution_count,
    executeAt: row.execute_at?.toISOString() ?? null,
    lastMessageNumber: row.last_message_number,
    recipient: { code: row.recipient_code, name: row.recipient_name },
    amountKopecks: Number(row.amount_kopecks),
    purpose: row.purpose,
    result: resultOf(row),
    rejection: rejectionOf(row),
  };
}

function toConsoleMessage(row: Selectable<OutgoingMessagesTable>) {
  return {
    messageNumber: row.message_number,
    kind: row.kind,
    body: row.body,
    sendAt: row.send_at.toISOString(),
    sendCount: row.send_count,
    deliveredAt: row.delivered_at?.toISOString() ?? null,
    lastError: row.last_error,
    faults: row.faults,
  };
}

function toConsoleAttempt(row: Selectable<ReceivedAttemptsTable>) {
  return {
    attemptId: row.attempt_id,
    attemptNumber: row.attempt_number,
    expiresAt: row.expires_at.toISOString(),
    receivedAt: row.received_at.toISOString(),
    outcome: row.outcome,
    faults: row.faults,
  };
}
