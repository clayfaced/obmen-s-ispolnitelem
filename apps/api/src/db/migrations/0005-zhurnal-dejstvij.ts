import { type Kysely, sql } from 'kysely';

/**
 * Журнал действий (ADR-0014): кто, когда, что и почему. Записи только добавляются: триггер
 * отвергает `UPDATE`, `DELETE` и `TRUNCATE`, кто бы их ни выполнял.
 *
 * - Автор пуст — действие «Системы».
 * - Виды действий — enum. Здесь те, из которых строится хронология инициатора; новые виды
 *   (попытка, запрос состояния, действия оператора, сверка) добавляются отдельными миграциями
 *   вместе с действиями.
 * - Ссылки на запуск сверки, сообщение исполнителя и запись очереди добавляются вместе с их
 *   таблицами.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`
      CREATE TYPE audit_action AS ENUM (
        'task_created',
        'receipt',
        'result',
        'rejection',
        'closed',
        'resumed',
        'replaced'
      )
    `.execute(trx);
    await sql`
      CREATE TYPE audit_object AS ENUM (
        'task',
        'reconciliation_run',
        'executor_message',
        'queue_record'
      )
    `.execute(trx);

    await trx.schema
      .createTable('audit_log')
      .addColumn('id', 'bigint', (col) => col.primaryKey().generatedAlwaysAsIdentity())
      .addColumn('at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
      .addColumn('actor_id', 'integer', (col) => col.references('users.id'))
      .addColumn('action', sql`audit_action`, (col) => col.notNull())
      .addColumn('object', sql`audit_object`, (col) => col.notNull())
      .addColumn('task_number', 'integer', (col) => col.references('tasks.number'))
      // Версия карточки после действия: по ней `409 task_changed` показывает, что изменилось.
      .addColumn('task_version', 'integer')
      // Суть — одной строкой для человека. У видов, которые видит инициатор, это строка хронологии.
      .addColumn('summary', 'text', (col) => col.notNull())
      .addColumn('reason', 'text')
      .addColumn('details', 'jsonb')
      .addCheckConstraint(
        'audit_log_task_object_has_task',
        sql`object <> 'task' OR task_number IS NOT NULL`,
      )
      .execute();

    // Хронология задания и журнал обмена в карточке.
    await sql`CREATE INDEX audit_log_task_idx ON audit_log (task_number, at, id)`.execute(trx);

    await sql`
      CREATE FUNCTION audit_log_append_only() RETURNS trigger
      LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'Журнал действий только дополняется: % запрещено', TG_OP
          USING ERRCODE = 'restrict_violation';
      END
      $$
    `.execute(trx);
    await sql`
      CREATE TRIGGER audit_log_no_update_delete
      BEFORE UPDATE OR DELETE ON audit_log
      FOR EACH ROW EXECUTE FUNCTION audit_log_append_only()
    `.execute(trx);
    await sql`
      CREATE TRIGGER audit_log_no_truncate
      BEFORE TRUNCATE ON audit_log
      FOR EACH STATEMENT EXECUTE FUNCTION audit_log_append_only()
    `.execute(trx);
  });
}
