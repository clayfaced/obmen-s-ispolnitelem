import { type Kysely, sql } from 'kysely';

/**
 * Задания (спецификация, «Схема БД приложения»; ADR-0003, 0015, 0016, 0020, 0021).
 *
 * - Задание само служит очередью доставки: срок следующего действия лежит в его строке (ADR-0020).
 * - Статус и техническое состояние — хранимые вычисляемые столбцы enum по трём входам: виду
 *   последних применённых сведений, отметке о закрытии и остановке по ошибке формата (ADR-0021).
 *   В PostgreSQL 18 вычисляемый столбец по умолчанию виртуальный, а виртуальный не бывает enum,
 *   поэтому `STORED` записан явно. То же правило есть в ядре (`statusOf`, `techStateOf`),
 *   совпадение проверяет `test/task-status-sql.test.ts`. Выражение меняется только через
 *   `ALTER COLUMN … SET EXPRESSION`, без пересоздания столбца: так сохраняются индексы.
 * - Порядок значений enum — порядок сортировки; новое значение — отдельной миграцией.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`CREATE TYPE info_kind AS ENUM ('none', 'receipt', 'result', 'rejection')`.execute(
      trx,
    );
    await sql`
      CREATE TYPE info_source AS ENUM ('attempt', 'message', 'status_query', 'reconciliation')
    `.execute(trx);
    await sql`
      CREATE TYPE task_status AS ENUM ('sending', 'accepted', 'done', 'rejected', 'closed')
    `.execute(trx);
    await sql`
      CREATE TYPE tech_state AS ENUM (
        'awaiting_attempt',
        'stopped_format_error',
        'awaiting_result',
        'result_received',
        'rejection_received',
        'closed_without_receipt',
        'closed_with_receipt'
      )
    `.execute(trx);
    // Попытка, которую запросил оператор и которая ещё не началась.
    await sql`CREATE TYPE manual_attempt AS ENUM ('retry_now', 'resume')`.execute(trx);

    await trx.schema
      .createTable('tasks')
      // Номер задания — из последовательности, пропуски допустимы. int4 хватает с запасом,
      // и драйвер pg отдаёт его числом, а не строкой.
      .addColumn('number', 'integer', (col) => col.primaryKey().generatedAlwaysAsIdentity())
      .addColumn('operation_key', 'uuid', (col) => col.notNull().unique())
      .addColumn('initiator_id', 'integer', (col) => col.notNull().references('users.id'))
      .addColumn('recipient_id', 'integer', (col) => col.notNull().references('recipients.id'))
      .addColumn('amount_kopecks', 'bigint', (col) => col.notNull())
      .addColumn('purpose', 'text', (col) => col.notNull())
      // Ключ отправки формы: уникален в паре с инициатором (ADR-0003).
      .addColumn('submission_key', 'uuid', (col) => col.notNull())
      .addColumn('separate_task', 'boolean', (col) => col.notNull().defaultTo(false))
      // «Заменяет»: у отклонённого задания не больше одной замены (ADR-0011).
      .addColumn('replaces_number', 'integer', (col) => col.unique().references('tasks.number'))
      .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
      // Время последнего изменения меняется вместе с версией карточки (ADR-0016).
      .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
      .addColumn('version', 'integer', (col) => col.notNull().defaultTo(1))

      // Входы правила статуса.
      .addColumn('info_kind', sql`info_kind`, (col) => col.notNull().defaultTo('none'))
      .addColumn('closed', 'boolean', (col) => col.notNull().defaultTo(false))
      .addColumn('format_stopped', 'boolean', (col) => col.notNull().defaultTo(false))

      // Последние применённые сведения исполнителя.
      .addColumn('info_seq', 'integer', (col) => col.notNull().defaultTo(0))
      .addColumn('info_source', sql`info_source`)
      .addColumn('receipt_at', 'timestamptz')
      .addColumn('payment_document', 'text')
      .addColumn('executed_at', 'timestamptz')
      .addColumn('rejection_code', 'text')
      .addColumn('rejection_text', 'text')

      // Закрытие «Считать выполненным» (ADR-0008).
      .addColumn('closed_by', 'integer', (col) => col.references('users.id'))
      .addColumn('closed_at', 'timestamptz')
      .addColumn('close_reason', 'text')
      .addColumn('ever_closed', 'boolean', (col) => col.notNull().defaultTo(false))

      // Правило статуса (ADR-0016): результат → отказ → закрыто → квитанция → передаётся.
      .addColumn('status', sql`task_status`, (col) =>
        col
          .notNull()
          .generatedAlwaysAs(
            sql`
              CASE
                WHEN info_kind = 'result' THEN 'done'::task_status
                WHEN info_kind = 'rejection' THEN 'rejected'::task_status
                WHEN closed THEN 'closed'::task_status
                WHEN info_kind = 'receipt' THEN 'accepted'::task_status
                ELSE 'sending'::task_status
              END
            `,
          )
          .stored(),
      )
      // Вычисляемый столбец не может ссылаться на другой вычисляемый, поэтому порядок проверки
      // статуса повторён здесь.
      .addColumn('tech_state', sql`tech_state`, (col) =>
        col
          .notNull()
          .generatedAlwaysAs(
            sql`
              CASE
                WHEN info_kind = 'result' THEN 'result_received'::tech_state
                WHEN info_kind = 'rejection' THEN 'rejection_received'::tech_state
                WHEN closed AND info_kind = 'receipt' THEN 'closed_with_receipt'::tech_state
                WHEN closed THEN 'closed_without_receipt'::tech_state
                WHEN info_kind = 'receipt' THEN 'awaiting_result'::tech_state
                WHEN format_stopped THEN 'stopped_format_error'::tech_state
                ELSE 'awaiting_attempt'::tech_state
              END
            `,
          )
          .stored(),
      )
      // Момент начала технического состояния: от него считаются причины очереди по времени.
      .addColumn('tech_state_since', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))

      // Расписание (ADR-0020).
      .addColumn('next_action_at', 'timestamptz')
      .addColumn('lease_expires_at', 'timestamptz')
      .addColumn('retry_pause_seconds', 'integer')
      .addColumn('status_query_interval_seconds', 'integer')
      .addColumn('failing_since', 'timestamptz')
      .addColumn('last_attempt_expires_at', 'timestamptz')
      .addColumn('pending_manual_attempt', sql`manual_attempt`)
      .addColumn('not_found_final_at', 'timestamptz')

      .addUniqueConstraint('tasks_initiator_submission_key_unique', [
        'initiator_id',
        'submission_key',
      ])
      .addCheckConstraint('tasks_amount_positive', sql`amount_kopecks > 0`)
      .addCheckConstraint(
        'tasks_purpose_length',
        sql`btrim(purpose) <> '' AND char_length(purpose) <= 210`,
      )
      .addCheckConstraint('tasks_version_positive', sql`version >= 1`)
      .addCheckConstraint('tasks_info_seq_not_negative', sql`info_seq >= 0`)
      .addCheckConstraint('tasks_replaces_other', sql`replaces_number <> number`)
      .execute();

    // Индексы ADR-0021. Уникальные индексы ключа операции, пары (инициатор, ключ отправки)
    // и ссылки «Заменяет» созданы ограничениями выше.
    await sql`
      CREATE INDEX tasks_initiator_status_updated_idx ON tasks (initiator_id, status, updated_at)
    `.execute(trx);
    await sql`CREATE INDEX tasks_status_updated_idx ON tasks (status, updated_at)`.execute(trx);
    await sql`
      CREATE INDEX tasks_tech_state_since_idx ON tasks (tech_state, tech_state_since)
    `.execute(trx);
    // Счётчик «Требуют моего действия»: отклонённые задания инициатора.
    await sql`
      CREATE INDEX tasks_rejected_initiator_idx ON tasks (initiator_id) WHERE status = 'rejected'
    `.execute(trx);
    // Выборка фонового процесса: задания, срок которых наступил, по возрастанию срока.
    await sql`
      CREATE INDEX tasks_next_action_idx ON tasks (next_action_at)
      WHERE next_action_at IS NOT NULL
    `.execute(trx);
  });
}
