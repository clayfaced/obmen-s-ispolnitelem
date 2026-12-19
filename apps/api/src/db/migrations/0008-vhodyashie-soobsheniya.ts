import { type Kysely, sql } from 'kysely';

/**
 * Входящие сообщения исполнителя в журнале действий (ADR-0014, ADR-0018): каждое сообщение
 * пишется в журнал в той же транзакции, где его применили или сохранили неразобранным.
 *
 * - Вид действия `message`. Новое значение enum нельзя использовать в транзакции, которая его
 *   добавила, поэтому оно здесь, отдельной миграцией.
 * - Ссылка на сообщение исполнителя: у записи с объектом «сообщение исполнителя» она обязательна.
 *   Разбор неразобранного сообщения оператором (тикет 20) ссылается на сообщение так же.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TYPE audit_action ADD VALUE 'message'`.execute(trx);
    await trx.schema
      .alterTable('audit_log')
      .addColumn('message_id', 'bigint', (col) => col.references('executor_messages.id'))
      .execute();
    await trx.schema
      .alterTable('audit_log')
      .addCheckConstraint(
        'audit_log_message_object_has_message',
        sql`object <> 'executor_message' OR message_id IS NOT NULL`,
      )
      .execute();
    // История сообщения: его приход и разбор оператором.
    await sql`
      CREATE INDEX audit_log_message_idx ON audit_log (message_id) WHERE message_id IS NOT NULL
    `.execute(trx);
  });
}
