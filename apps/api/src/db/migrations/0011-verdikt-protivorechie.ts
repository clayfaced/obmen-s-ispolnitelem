import { type Kysely, sql } from 'kysely';

/**
 * Вердикт «противоречие» называется так же, как запись очереди «Противоречивые сведения»
 * (`contradiction`): одно понятие — одно имя. Значение переименовывается, строки не меняются.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TYPE info_verdict RENAME VALUE 'conflict' TO 'contradiction'`.execute(trx);
  });
}
