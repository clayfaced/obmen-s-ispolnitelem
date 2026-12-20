import { type Kysely, sql } from 'kysely';

/**
 * Экран «Журнал действий» (ADR-0014): все записи по всем объектам, новые первыми, постранично,
 * с фильтрами по автору, виду действия и периоду. Каждому фильтру — индекс, который отдаёт
 * его записи уже в порядке экрана, `(at, id)` по убыванию:
 *
 * - без фильтра и только период — `(at, id)`;
 * - вид действия (и период) — `(action, at, id)`;
 * - автор (и период) — `(actor_id, at, id)`; «Система» — пустой автор, он тоже в индексе.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`CREATE INDEX audit_log_at_idx ON audit_log (at, id)`.execute(trx);
    await sql`CREATE INDEX audit_log_action_idx ON audit_log (action, at, id)`.execute(trx);
    await sql`CREATE INDEX audit_log_actor_idx ON audit_log (actor_id, at, id)`.execute(trx);
  });
}
