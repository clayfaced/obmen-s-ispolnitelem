import { type Kysely, sql } from 'kysely';

/**
 * Обмен с исполнителем (спецификация, «Схема БД приложения»; ADR-0005, 0006, 0007, 0016, 0018,
 * 0020): попытки, запросы состояния, сообщения исполнителя, сведения исполнителя и записи очереди.
 *
 * - Попытку фоновый процесс записывает при захвате с исходом «отправляется» и сроком действия,
 *   исход — на шаге 3. Брошенная попытка получает «исход неизвестен» при следующем захвате.
 * - Сообщения исполнителя хранят исходный вид всего, что пришло от исполнителя: входящие
 *   сообщения и неразобранные ответы на попытку и на запрос состояния. Экран «Неразобранные
 *   сообщения» показывает строки с итогом разбора, отличным от «разобрано».
 * - Сведения исполнителя — всё полученное по заданию с вердиктом; по ним распознаётся точный повтор.
 * - Записи очереди — причины, которые снимает только оператор. Их создаёт ядро правил при
 *   применении сведений (противоречие, сведения после закрытия) и сверка (расхождение).
 * - Ссылки на запуск сверки добавляются вместе с таблицей запусков.
 * - Значения enum повторяют ядро правил (`src/rules/model.ts`), порядок — порядок сортировки.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`CREATE TYPE attempt_trigger AS ENUM ('system', 'retry_now', 'resume')`.execute(trx);
    await sql`
      CREATE TYPE attempt_outcome AS ENUM (
        'sending',
        'receipt',
        'rejected',
        'format_error',
        'attempt_expired',
        'temporary_failure',
        'unparsed',
        'unknown'
      )
    `.execute(trx);
    await sql`CREATE TYPE status_query_initiator AS ENUM ('system', 'operator')`.execute(trx);
    await sql`
      CREATE TYPE status_query_outcome AS ENUM (
        'info_received',
        'not_found',
        'not_found_final',
        'temporary_failure',
        'unparsed'
      )
    `.execute(trx);
    await sql`
      CREATE TYPE executor_message_source AS ENUM (
        'message',
        'attempt_response',
        'status_query_response'
      )
    `.execute(trx);
    await sql`
      CREATE TYPE message_parse_result AS ENUM ('parsed', 'unparsed', 'unknown_key')
    `.execute(trx);
    await sql`
      CREATE TYPE info_verdict AS ENUM ('applied', 'stale', 'duplicate', 'conflict')
    `.execute(trx);
    await sql`
      CREATE TYPE queue_record_kind AS ENUM ('contradiction', 'after_close', 'discrepancy')
    `.execute(trx);

    // Попытки (ADR-0005, ADR-0020).
    await trx.schema
      .createTable('attempts')
      // UUID v7 пишет приложение: тот же идентификатор уходит исполнителю.
      .addColumn('id', 'uuid', (col) => col.primaryKey())
      .addColumn('task_number', 'integer', (col) => col.notNull().references('tasks.number'))
      .addColumn('attempt_number', 'integer', (col) => col.notNull())
      .addColumn('trigger', sql`attempt_trigger`, (col) => col.notNull())
      // Время захвата: попытка записывается до отправки.
      .addColumn('started_at', 'timestamptz', (col) => col.notNull())
      // Срок действия попытки (ADR-0018): записывается до отправки и уходит исполнителю.
      .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
      .addColumn('outcome', sql`attempt_outcome`, (col) => col.notNull().defaultTo('sending'))
      .addColumn('outcome_at', 'timestamptz')
      // Подробность сбоя: код HTTP, сетевая ошибка, текст ошибки формата.
      .addColumn('failure_detail', 'text')
      .addUniqueConstraint('attempts_task_number_unique', ['task_number', 'attempt_number'])
      .addCheckConstraint('attempts_number_positive', sql`attempt_number >= 1`)
      .addCheckConstraint(
        'attempts_outcome_at_when_finished',
        sql`(outcome = 'sending') = (outcome_at IS NULL)`,
      )
      .execute();

    // Запросы состояния. Строка пишется вместе с исходом запроса.
    await trx.schema
      .createTable('status_queries')
      .addColumn('id', 'bigint', (col) => col.primaryKey().generatedAlwaysAsIdentity())
      .addColumn('task_number', 'integer', (col) => col.notNull().references('tasks.number'))
      .addColumn('initiated_by', sql`status_query_initiator`, (col) => col.notNull())
      // Оператор, который запросил состояние; у запросов «Системы» пусто.
      .addColumn('actor_id', 'integer', (col) => col.references('users.id'))
      .addColumn('started_at', 'timestamptz', (col) => col.notNull())
      .addColumn('finished_at', 'timestamptz', (col) => col.notNull())
      .addColumn('outcome', sql`status_query_outcome`, (col) => col.notNull())
      .addColumn('failure_detail', 'text')
      .addCheckConstraint(
        'status_queries_operator_has_actor',
        sql`(initiated_by = 'operator') = (actor_id IS NOT NULL)`,
      )
      .execute();
    await sql`
      CREATE INDEX status_queries_task_idx ON status_queries (task_number, started_at)
    `.execute(trx);

    // Сообщения исполнителя в исходном виде (ADR-0007, ADR-0018).
    await trx.schema
      .createTable('executor_messages')
      .addColumn('id', 'bigint', (col) => col.primaryKey().generatedAlwaysAsIdentity())
      .addColumn('source', sql`executor_message_source`, (col) => col.notNull())
      .addColumn('received_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
      // Тело как пришло: оно может не быть JSON.
      .addColumn('body', 'text', (col) => col.notNull())
      // Ключ операции, если его удалось найти, и задание с этим ключом.
      .addColumn('operation_key', 'uuid')
      .addColumn('task_number', 'integer', (col) => col.references('tasks.number'))
      .addColumn('parse_result', sql`message_parse_result`, (col) => col.notNull())
      .addColumn('attempt_id', 'uuid', (col) => col.references('attempts.id'))
      .addColumn('status_query_id', 'bigint', (col) => col.references('status_queries.id'))
      // Разбор оператором — только у неразобранных.
      .addColumn('resolved_by', 'integer', (col) => col.references('users.id'))
      .addColumn('resolved_at', 'timestamptz')
      .addColumn('resolution_comment', 'text')
      .addCheckConstraint(
        'executor_messages_response_has_exchange',
        sql`
          (source <> 'attempt_response' OR attempt_id IS NOT NULL)
          AND (source <> 'status_query_response' OR status_query_id IS NOT NULL)
        `,
      )
      .addCheckConstraint(
        'executor_messages_resolution_complete',
        sql`(resolved_at IS NULL) = (resolved_by IS NULL)
          AND (resolved_at IS NULL) = (resolution_comment IS NULL)`,
      )
      .execute();
    // Экран и счётчик неразобранных сообщений.
    await sql`
      CREATE INDEX executor_messages_unresolved_idx ON executor_messages (received_at, id)
      WHERE parse_result <> 'parsed' AND resolved_at IS NULL
    `.execute(trx);
    await sql`
      CREATE INDEX executor_messages_task_idx ON executor_messages (task_number)
      WHERE task_number IS NOT NULL
    `.execute(trx);

    // Сведения исполнителя: всё полученное по заданию с вердиктом (ADR-0006, ADR-0016).
    await trx.schema
      .createTable('executor_info')
      .addColumn('id', 'bigint', (col) => col.primaryKey().generatedAlwaysAsIdentity())
      .addColumn('task_number', 'integer', (col) => col.notNull().references('tasks.number'))
      .addColumn('source', sql`info_source`, (col) => col.notNull())
      .addColumn('attempt_id', 'uuid', (col) => col.references('attempts.id'))
      .addColumn('status_query_id', 'bigint', (col) => col.references('status_queries.id'))
      .addColumn('message_id', 'bigint', (col) => col.references('executor_messages.id'))
      // Номер сообщения внутри операции.
      .addColumn('seq', 'integer', (col) => col.notNull())
      .addColumn('kind', sql`info_kind`, (col) => col.notNull())
      .addColumn('payment_document', 'text')
      .addColumn('executed_at', 'timestamptz')
      .addColumn('rejection_code', 'text')
      .addColumn('rejection_text', 'text')
      // Исходный вид: состояние операции или сообщение, как их прислал исполнитель.
      .addColumn('raw', 'jsonb', (col) => col.notNull())
      .addColumn('received_at', 'timestamptz', (col) => col.notNull())
      .addColumn('verdict', sql`info_verdict`, (col) => col.notNull())
      .addCheckConstraint('executor_info_seq_positive', sql`seq >= 1`)
      .addCheckConstraint('executor_info_kind_known', sql`kind <> 'none'`)
      .addCheckConstraint(
        'executor_info_content_matches_kind',
        sql`
          (kind <> 'result' OR (payment_document IS NOT NULL AND executed_at IS NOT NULL))
          AND (kind <> 'rejection' OR (rejection_code IS NOT NULL AND rejection_text IS NOT NULL))
        `,
      )
      .addCheckConstraint(
        'executor_info_source_link',
        sql`
          (source <> 'attempt' OR attempt_id IS NOT NULL)
          AND (source <> 'status_query' OR status_query_id IS NOT NULL)
          AND (source <> 'message' OR message_id IS NOT NULL)
        `,
      )
      .execute();
    // Точный повтор распознаётся по сведениям с тем же номером сообщения.
    await sql`CREATE INDEX executor_info_task_seq_idx ON executor_info (task_number, seq)`.execute(
      trx,
    );

    // Записи очереди: причины, которые снимает только оператор (ADR-0016).
    await trx.schema
      .createTable('queue_records')
      .addColumn('id', 'bigint', (col) => col.primaryKey().generatedAlwaysAsIdentity())
      .addColumn('kind', sql`queue_record_kind`, (col) => col.notNull())
      // У расхождения по операции, которой у нас нет, задания нет — есть только ключ операции.
      .addColumn('task_number', 'integer', (col) => col.references('tasks.number'))
      .addColumn('operation_key', 'uuid', (col) => col.notNull())
      .addColumn('critical', 'boolean', (col) => col.notNull().defaultTo(false))
      .addColumn('description', 'text', (col) => col.notNull())
      // Отпечаток содержания расхождения: по нему повторная сверка узнаёт уже разобранное.
      .addColumn('fingerprint', 'text')
      .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
      .addColumn('resolved_by', 'integer', (col) => col.references('users.id'))
      .addColumn('resolved_at', 'timestamptz')
      .addColumn('resolution_comment', 'text')
      .addCheckConstraint(
        'queue_records_task_unless_discrepancy',
        sql`kind = 'discrepancy' OR task_number IS NOT NULL`,
      )
      .addCheckConstraint(
        'queue_records_resolution_complete',
        sql`(resolved_at IS NULL) = (resolved_by IS NULL)
          AND (resolved_at IS NULL) = (resolution_comment IS NULL)`,
      )
      .execute();
    // Очередь оператора: группы по виду, внутри старые сверху.
    await sql`
      CREATE INDEX queue_records_open_idx ON queue_records (kind, created_at)
      WHERE resolved_at IS NULL
    `.execute(trx);
    // Открытые записи задания: карточка и доступность «Отметить разобранным».
    await sql`
      CREATE INDEX queue_records_open_task_idx ON queue_records (task_number)
      WHERE resolved_at IS NULL
    `.execute(trx);
  });
}
