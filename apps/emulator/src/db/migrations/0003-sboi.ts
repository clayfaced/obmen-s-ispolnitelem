import { type Kysely, sql } from 'kysely';

/**
 * Сбои пульта (ADR-0010): действующие сбои и их след в журнале попыток и в исходящих сообщениях.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`
      CREATE TYPE fault_kind AS ENUM (
        'unavailable',
        'response_lost',
        'duplicate_result',
        'result_delay',
        'attempt_delay',
        'garbled_message',
        'format_error',
        'contradictory_outcome',
        'no_idempotency'
      )
    `.execute(trx);

    // Один сбой одного вида на область: все операции (ключ пуст) или один ключ операции.
    // Повторное включение заменяет прежнее. Исчерпанный сбой удаляется.
    await sql`
      CREATE TABLE faults (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        kind fault_kind NOT NULL,
        operation_key uuid,
        -- Сколько срабатываний осталось. Пусто — до выключения.
        remaining integer CHECK (remaining >= 1),
        delay_seconds integer CHECK (delay_seconds >= 1),
        enabled_at timestamptz NOT NULL,
        CONSTRAINT faults_scope_key UNIQUE NULLS NOT DISTINCT (kind, operation_key),
        CHECK ((kind IN ('result_delay', 'attempt_delay')) = (delay_seconds IS NOT NULL))
      )
    `.execute(trx);

    // Сбой, сработавший на попытке или сообщении, остаётся в их записи: пульт показывает,
    // какая попытка была задержана или осталась без ответа и какое сообщение ушло испорченным.
    // Массив текстовый, а не `fault_kind[]`: его pg разбирает сам.
    for (const table of ['received_attempts', 'outgoing_messages']) {
      await sql`
        ALTER TABLE ${sql.table(table)}
        ADD COLUMN faults text[] NOT NULL DEFAULT '{}'
        CHECK (faults <@ enum_range(NULL::fault_kind)::text[])
      `.execute(trx);
    }
    // Попытка, получившая ошибку формата от сбоя, разобрана и попадает в журнал.
    await sql`ALTER TYPE attempt_outcome ADD VALUE 'format_error'`.execute(trx);
  });
}
