import { type Kysely, sql } from 'kysely';

/**
 * Начало доставки (ADR-0016): создание задания или последнее «Возобновить доставку».
 * От него считается «Долго не доставляется»: ручной повтор после ошибки формата отсчёт не
 * сбрасывает. У заданий, созданных раньше, начало доставки — последнее возобновление из журнала
 * действий, иначе создание.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await trx.schema.alterTable('tasks').addColumn('delivery_started_at', 'timestamptz').execute();
    await sql`
      UPDATE tasks t
      SET delivery_started_at = coalesce(
        (
          SELECT max(a.at)
          FROM audit_log a
          WHERE a.task_number = t.number AND a.action = 'resumed'
        ),
        t.created_at
      )
    `.execute(trx);
    await trx.schema
      .alterTable('tasks')
      .alterColumn('delivery_started_at', (col) => col.setNotNull())
      .alterColumn('delivery_started_at', (col) => col.setDefault(sql`now()`))
      .execute();
  });
}
