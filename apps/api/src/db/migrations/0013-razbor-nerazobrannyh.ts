import { type Kysely, sql } from 'kysely';

/**
 * «Отметить разобранным» (ADR-0014) и экран «Неразобранные сообщения».
 *
 * - Вид действия журнала `resolved`: разбор оператором с комментарием. Объект записи говорит,
 *   что разобрано: сообщение исполнителя или запись очереди. Новое значение enum нельзя
 *   использовать в транзакции, которая его добавила, поэтому оно здесь, отдельной миграцией.
 * - Фильтры «Разобраны» и «Все»: частичный индекс по всем неразобранным приложением, новые
 *   первыми. Их немного рядом с разобранными, поэтому список не перебирает все сообщения.
 *   «Не разобраны» и счётчик обслуживает индекс `executor_messages_unresolved_idx`.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TYPE audit_action ADD VALUE 'resolved'`.execute(trx);
    await sql`
      CREATE INDEX executor_messages_unparsed_idx ON executor_messages (received_at, id)
      WHERE parse_result <> 'parsed'
    `.execute(trx);
  });
}
