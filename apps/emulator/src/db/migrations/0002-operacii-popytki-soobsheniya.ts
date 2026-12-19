import { type Kysely, sql } from 'kysely';

/**
 * Собственное состояние эмулятора (ADR-0019): операции со счётчиком исполнений, журнал
 * полученных попыток, исходящие сообщения со сроком отправки и действующие настройки.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`CREATE TYPE operation_state AS ENUM ('accepted', 'executed', 'rejected')`.execute(
      trx,
    );

    // Операция регистрируется по ключу операции один раз. Счётчик исполнений эмулятор ведёт
    // независимо от приложения: это доказательство, что повтор не исполнил операцию снова.
    await sql`
      CREATE TABLE operations (
        operation_key uuid PRIMARY KEY,
        recipient_code text NOT NULL,
        recipient_name text NOT NULL,
        amount_kopecks bigint NOT NULL CHECK (amount_kopecks > 0),
        purpose text NOT NULL,
        registered_at timestamptz NOT NULL,
        state operation_state NOT NULL,
        execution_count integer NOT NULL DEFAULT 0 CHECK (execution_count >= 0),
        -- Срок исполнения. Пусто, если исполнение не запланировано.
        execute_at timestamptz,
        payment_document_number text,
        executed_at timestamptz,
        rejection_code text,
        rejection_message text,
        -- Номер последнего сообщения: квитанция и отказ при регистрации — 1, итог — следующий.
        last_message_number integer NOT NULL CHECK (last_message_number >= 1),
        CHECK ((state = 'rejected') = (rejection_code IS NOT NULL)),
        CHECK ((state = 'executed') = (executed_at IS NOT NULL))
      )
    `.execute(trx);
    await sql`
      CREATE INDEX operations_due_idx ON operations (execute_at)
      WHERE state = 'accepted' AND execute_at IS NOT NULL
    `.execute(trx);
    await sql`CREATE INDEX operations_registered_at_idx ON operations (registered_at)`.execute(trx);

    await sql`
      CREATE TYPE attempt_outcome AS ENUM ('registered', 'known_state', 'rejected', 'attempt_expired')
    `.execute(trx);
    // Журнал разобранных попыток. Запрос, который не удалось разобрать, попадает только в лог.
    await sql`
      CREATE TABLE received_attempts (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        operation_key uuid NOT NULL,
        attempt_id uuid NOT NULL,
        attempt_number integer NOT NULL,
        expires_at timestamptz NOT NULL,
        received_at timestamptz NOT NULL,
        outcome attempt_outcome NOT NULL
      )
    `.execute(trx);
    await sql`
      CREATE INDEX received_attempts_operation_idx ON received_attempts (operation_key, received_at)
    `.execute(trx);

    await sql`CREATE TYPE message_kind AS ENUM ('receipt', 'result', 'rejection')`.execute(trx);
    // Исходящие сообщения ждут своего срока отправки и повторяются до ответа 2xx (ADR-0018).
    await sql`
      CREATE TABLE outgoing_messages (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        operation_key uuid NOT NULL REFERENCES operations (operation_key),
        message_number integer NOT NULL CHECK (message_number >= 1),
        kind message_kind NOT NULL,
        -- json, а не jsonb: тело уходит приложению с тем же порядком полей, с каким записано.
        body json NOT NULL,
        created_at timestamptz NOT NULL,
        send_at timestamptz NOT NULL,
        send_count integer NOT NULL DEFAULT 0 CHECK (send_count >= 0),
        delivered_at timestamptz,
        last_error text
      )
    `.execute(trx);
    await sql`
      CREATE INDEX outgoing_messages_due_idx ON outgoing_messages (send_at)
      WHERE delivered_at IS NULL
    `.execute(trx);
    await sql`
      CREATE INDEX outgoing_messages_operation_idx
      ON outgoing_messages (operation_key, message_number)
    `.execute(trx);

    // Действующие настройки исполнителя: одна строка, при старте записывается из окружения.
    await sql`
      CREATE TABLE settings (
        id boolean PRIMARY KEY DEFAULT true CHECK (id),
        execution_delay_seconds integer NOT NULL CHECK (execution_delay_seconds >= 0),
        amount_limit_kopecks bigint NOT NULL CHECK (amount_limit_kopecks > 0),
        blocked_recipient_codes text[] NOT NULL,
        updated_at timestamptz NOT NULL
      )
    `.execute(trx);

    await sql`CREATE SEQUENCE payment_document_number_seq START 100001`.execute(trx);
  });
}
