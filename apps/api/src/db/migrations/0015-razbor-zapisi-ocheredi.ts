import { type Kysely, sql } from 'kysely';

/**
 * «Отметить разобранным» запись очереди (ADR-0014, ADR-0016): запись журнала действий о разборе
 * ссылается на разобранную запись очереди. У записи с объектом «запись очереди» ссылка
 * обязательна — так же, как у сообщения исполнителя.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await trx.schema
      .alterTable('audit_log')
      .addColumn('queue_record_id', 'bigint', (col) => col.references('queue_records.id'))
      .execute();
    await trx.schema
      .alterTable('audit_log')
      .addCheckConstraint(
        'audit_log_queue_record_object_has_record',
        sql`object <> 'queue_record' OR queue_record_id IS NOT NULL`,
      )
      .execute();
  });
}
