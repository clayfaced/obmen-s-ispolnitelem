import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { Selectable } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { FaultKind, OutgoingMessagesTable } from '../db/schema.js';
import { faultCovers, FaultsService } from '../faults/faults.service.js';
import { SETTINGS } from '../settings/settings.module.js';
import type { Settings } from '../settings/settings.js';
import { Ticker } from '../shared/ticker.js';

/** Сколько сообщений отправляется за один шаг. */
const BATCH_SIZE = 20;

type MessageRow = Selectable<OutgoingMessagesTable>;
type Delivery = { delivered: true } | { delivered: false; error: string };

/**
 * Отправка сообщений «хотя бы раз» (ADR-0018, ADR-0019). Раз в интервал эмулятор берёт
 * сообщения, срок отправки которых наступил (`FOR UPDATE SKIP LOCKED`), и отправляет их на адрес
 * приложения. Без ответа 2xx сообщение уходит снова с тем же номером, пауза удваивается до потолка.
 *
 * Сбои пульта (ADR-0010): при «недоступности» сообщения операции не отправляются,
 * «неразбираемое сообщение» портит тело одной отправки, отказ «противоречивого итога» ждёт,
 * пока доставлен результат.
 */
@Injectable()
export class MessageSenderService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger('Сообщения');
  private readonly ticker: Ticker;

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly faults: FaultsService,
  ) {
    this.ticker = new Ticker(
      settings.pollIntervalMs,
      () => this.sendDue(),
      (error) => this.logger.error({ err: error }, 'Шаг отправки не удался'),
    );
  }

  onApplicationBootstrap(): void {
    this.ticker.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.ticker.stop();
  }

  /** Отправляет сообщения, срок отправки которых наступил. */
  async sendDue(now = new Date()): Promise<void> {
    await this.db.transaction().execute(async (trx) => {
      const due = await trx
        .selectFrom('outgoing_messages')
        .selectAll()
        .where('delivered_at', 'is', null)
        .where('send_at', '<=', now)
        // Сбой «недоступность»: сообщения операции, для которой он включён, не отправляются.
        .where((outer) =>
          outer.not(
            outer.exists(
              outer
                .selectFrom('faults')
                .select('faults.id')
                .where(faultCovers('unavailable', outer.ref('outgoing_messages.operation_key'))),
            ),
          ),
        )
        // Сбой «противоречивый итог»: отказ уходит только после доставки результата (ADR-0010).
        .where((outer) =>
          outer.not(
            outer.and([
              outer(
                outer.val<FaultKind>('contradictory_outcome'),
                '=',
                outer.fn.any('outgoing_messages.faults'),
              ),
              outer.exists(
                outer
                  .selectFrom('outgoing_messages as earlier')
                  .select('earlier.id')
                  .whereRef('earlier.operation_key', '=', 'outgoing_messages.operation_key')
                  .whereRef('earlier.message_number', '<', 'outgoing_messages.message_number')
                  .where('earlier.delivered_at', 'is', null),
              ),
            ]),
          ),
        )
        .orderBy('send_at')
        .orderBy('id')
        .limit(BATCH_SIZE)
        .forUpdate()
        .skipLocked()
        .execute();
      // Сбой «неразбираемое сообщение»: срабатывание — одна отправка.
      const faults = due.length > 0 ? await this.faults.activeKinds(trx) : new Set<FaultKind>();
      const garbled: boolean[] = [];
      for (const message of due) {
        const fault = await this.faults.takeIfActive(
          faults,
          'garbled_message',
          message.operation_key,
          trx,
        );
        garbled.push(fault !== null);
      }
      // Строки заблокированы до конца транзакции: другой шаг их не возьмёт, пока идёт отправка.
      const deliveries = await Promise.all(
        due.map((message, index) => this.send(message, garbled[index]!)),
      );
      const sentAt = new Date();
      for (const [index, message] of due.entries()) {
        const delivery = deliveries[index]!;
        const sendCount = message.send_count + 1;
        await trx
          .updateTable('outgoing_messages')
          .set({
            ...(delivery.delivered
              ? { send_count: sendCount, delivered_at: sentAt, last_error: null }
              : {
                  send_count: sendCount,
                  send_at: new Date(sentAt.getTime() + this.pauseMs(sendCount)),
                  last_error: delivery.error,
                }),
            ...(garbled[index] &&
              !message.faults.includes('garbled_message') && {
                faults: [...message.faults, 'garbled_message' as const],
              }),
          })
          .where('id', '=', message.id)
          .execute();
        this.log(message, sendCount, delivery, garbled[index]!);
      }
    });
  }

  /** Пауза после неудачной отправки с номером `sendCount`: удваивается до потолка. */
  private pauseMs(sendCount: number): number {
    const { retryPauseMinSeconds, retryPauseMaxSeconds } = this.settings.messages;
    return Math.min(retryPauseMinSeconds * 2 ** (sendCount - 1), retryPauseMaxSeconds) * 1_000;
  }

  /** Отправка тела сообщения; испорченное тело — первые 70 % текста, ключ операции в нём есть. */
  private async send(message: MessageRow, garbled: boolean): Promise<Delivery> {
    const text = JSON.stringify(message.body);
    try {
      const response = await fetch(this.settings.appMessagesUrl, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.settings.executorToken}`,
          'content-type': 'application/json',
        },
        body: garbled ? text.slice(0, Math.floor(text.length * 0.7)) : text,
        signal: AbortSignal.timeout(this.settings.messages.timeoutMs),
      });
      await response.arrayBuffer().catch(() => undefined);
      return response.ok
        ? { delivered: true }
        : { delivered: false, error: `приложение ответило ${response.status}` };
    } catch (error) {
      const cause = error instanceof Error ? (error.cause ?? error) : error;
      return {
        delivered: false,
        error: cause instanceof Error ? cause.message : String(cause),
      };
    }
  }

  private log(message: MessageRow, sendCount: number, delivery: Delivery, garbled: boolean): void {
    const fields = {
      operationKey: message.operation_key,
      messageNumber: message.message_number,
      kind: message.kind,
      sendCount,
      ...(garbled && { fault: 'garbled_message' }),
    };
    if (delivery.delivered) {
      this.logger.log(fields, 'Сообщение доставлено');
    } else {
      this.logger.warn({ ...fields, error: delivery.error }, 'Сообщение не доставлено');
    }
  }
}
