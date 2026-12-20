import { Inject, Injectable } from '@nestjs/common';
import type { CompletionReport, CompletionReportQuery } from '@obmen/contracts';
import type { NotNull } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import { recipientOf } from '../recipients/recipient-row.js';

/**
 * Отчёт о выполнении: свои задания «Выполнено», у которых время исполнения попадает в период
 * (ADR-0004), и итог по количеству и сумме. Других статусов в отчёте нет, даже если сведения
 * о результате у задания есть: отчёт не обещает невыплаченного.
 */
@Injectable()
export class CompletionReportService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async report(
    initiatorId: number,
    { from, to }: CompletionReportQuery,
  ): Promise<CompletionReport> {
    const rows = await this.db
      .selectFrom('tasks as t')
      .innerJoin('recipients as r', 'r.id', 't.recipient_id')
      .where('t.initiator_id', '=', initiatorId)
      .where('t.status', '=', 'done')
      .where('t.executed_at', '>=', new Date(from))
      .where('t.executed_at', '<', new Date(to))
      .select([
        't.number',
        't.amount_kopecks',
        't.payment_document',
        't.executed_at',
        'r.id as recipient_id',
        'r.code as recipient_code',
        'r.name as recipient_name',
      ])
      // «Выполнено» — это результат: номер документа и время исполнения у него есть всегда.
      .$narrowType<{ payment_document: NotNull; executed_at: NotNull }>()
      .orderBy('t.executed_at')
      .orderBy('t.number')
      .execute();

    const items = rows.map((row) => ({
      number: row.number,
      recipient: recipientOf(row),
      amountKopecks: Number(row.amount_kopecks),
      paymentDocument: row.payment_document,
      executedAt: row.executed_at.toISOString(),
    }));
    // Итог считается по тем же строкам, что в ответе: он не может разойтись с ними.
    return {
      items,
      total: {
        count: items.length,
        amountKopecks: items.reduce((sum, item) => sum + item.amountKopecks, 0),
      },
    };
  }
}
