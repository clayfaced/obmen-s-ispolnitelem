import type { Kysely } from 'kysely';
import type { DB } from '../db/schema.generated.js';
import type { ExecutorInfo, InfoSource, Verdict } from '../rules/index.js';

/**
 * Сведения исполнителя, уже полученные по заданию с этим номером сообщения: по ним ядро
 * распознаёт точный повтор (ADR-0006). Читать в той же транзакции, где задание заблокировано.
 */
export async function receivedInfo(
  db: Kysely<DB>,
  taskNumber: number,
  seq: number,
): Promise<ExecutorInfo[]> {
  const rows = await db
    .selectFrom('executor_info')
    .select(['kind', 'seq', 'payment_document', 'executed_at', 'rejection_code', 'rejection_text'])
    .where('task_number', '=', taskNumber)
    .where('seq', '=', seq)
    .execute();
  return rows.map((row): ExecutorInfo => {
    switch (row.kind) {
      case 'result':
        return {
          kind: 'result',
          seq: row.seq,
          paymentDocument: row.payment_document ?? '',
          executedAt: row.executed_at ?? new Date(0),
        };
      case 'rejection':
        return {
          kind: 'rejection',
          seq: row.seq,
          reasonCode: row.rejection_code ?? '',
          reasonText: row.rejection_text ?? '',
        };
      default:
        return { kind: 'receipt', seq: row.seq };
    }
  });
}

/** Откуда пришли сведения: ссылка на попытку, запрос состояния, сообщение или запуск сверки. */
export type InfoOrigin =
  | { source: Extract<InfoSource, 'attempt'>; attemptId: string }
  | { source: Extract<InfoSource, 'status_query'>; statusQueryId: string }
  | { source: Extract<InfoSource, 'message'>; messageId: string }
  | { source: Extract<InfoSource, 'reconciliation'>; reconciliationRunId: string };

export interface ReceivedInfo {
  taskNumber: number;
  origin: InfoOrigin;
  info: ExecutorInfo;
  /** Исходный вид: состояние операции или сообщение, как их прислал исполнитель. */
  raw: unknown;
  receivedAt: Date;
  verdict: Verdict;
}

/** Сохраняет полученные сведения с вердиктом ядра — в той же транзакции, что и решение. */
export async function saveInfo(db: Kysely<DB>, entry: ReceivedInfo): Promise<void> {
  const { info, origin } = entry;
  await db
    .insertInto('executor_info')
    .values({
      task_number: entry.taskNumber,
      source: origin.source,
      attempt_id: origin.source === 'attempt' ? origin.attemptId : null,
      status_query_id: origin.source === 'status_query' ? origin.statusQueryId : null,
      message_id: origin.source === 'message' ? origin.messageId : null,
      reconciliation_run_id: origin.source === 'reconciliation' ? origin.reconciliationRunId : null,
      seq: info.seq,
      kind: info.kind,
      payment_document: info.kind === 'result' ? info.paymentDocument : null,
      executed_at: info.kind === 'result' ? info.executedAt : null,
      rejection_code: info.kind === 'rejection' ? info.reasonCode : null,
      rejection_text: info.kind === 'rejection' ? info.reasonText : null,
      // Строкой: драйвер pg превратил бы массив в массив PostgreSQL, а не в JSON.
      raw: JSON.stringify(entry.raw),
      received_at: entry.receivedAt,
      verdict: entry.verdict,
    })
    .execute();
}
