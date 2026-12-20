import { type Kysely, sql } from 'kysely';

/**
 * Справочник получателей (ADR-0015). Получатели вымышленные, задаются демо-данными и в интерфейсе
 * не редактируются. Код уходит исполнителю в содержании выплаты, название видят люди.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await trx.schema
      .createTable('recipients')
      .addColumn('id', 'integer', (col) => col.primaryKey().generatedAlwaysAsIdentity())
      .addColumn('code', 'text', (col) => col.notNull().unique())
      .addColumn('name', 'text', (col) => col.notNull())
      .addCheckConstraint('recipients_code_not_blank', sql`btrim(code) <> ''`)
      .addCheckConstraint('recipients_name_not_blank', sql`btrim(name) <> ''`)
      .execute();
  });
}
