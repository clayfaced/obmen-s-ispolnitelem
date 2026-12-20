import { type Kysely, sql } from 'kysely';

/**
 * Сводка записи очереди: суть одной строкой, с риска («Возможна двойная выплата · документ …»).
 * Её пишет ядро правил вместе с описанием; строка очереди показывает сводку, полное описание —
 * в подсказке. Уже созданным записям сводка ставится по виду: точного факта у них не сохранено.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await trx.schema.alterTable('queue_records').addColumn('summary', 'text').execute();
    await sql`
      UPDATE queue_records SET summary = CASE kind
        WHEN 'after_close' THEN 'Возможна двойная выплата · сведения после закрытия'
        WHEN 'contradiction' THEN 'Итог под сомнением · второй итог не совпал с первым'
        ELSE description
      END
    `.execute(trx);
    await trx.schema
      .alterTable('queue_records')
      .alterColumn('summary', (col) => col.setNotNull())
      .execute();
  });
}
