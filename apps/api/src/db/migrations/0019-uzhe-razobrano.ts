import { type Kysely, sql } from 'kysely';

/**
 * Категория сверки «уже разобрано» (спецификация, «Сверка»): расхождение с тем же отпечатком
 * оператор уже отметил разобранным — сверка только считает его. Новое значение enum —
 * отдельной миграцией, в конец: порядок значений — порядок итогов.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`ALTER TYPE reconciliation_category ADD VALUE 'already_resolved'`.execute(trx);
  });
}
