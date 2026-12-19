import { type Kysely, sql } from 'kysely';

/**
 * Пользователи и сессии (ADR-0002, спецификация «Вход, роли и сессии»).
 *
 * - У пользователя ровно одна роль. Пароль хранится хешем scrypt со случайной солью.
 * - Сессия хранится в БД: в cookie лежит случайный токен, здесь — только его SHA-256.
 *   Сессия скользящая: каждое обращение сдвигает `expires_at`. Выход удаляет строку.
 */
export async function up(db: Kysely<any>): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`CREATE TYPE user_role AS ENUM ('initiator', 'operator')`.execute(trx);

    await trx.schema
      .createTable('users')
      .addColumn('id', 'integer', (col) => col.primaryKey().generatedAlwaysAsIdentity())
      .addColumn('login', 'text', (col) => col.notNull().unique())
      .addColumn('password_hash', 'text', (col) => col.notNull())
      .addColumn('role', sql`user_role`, (col) => col.notNull())
      .addColumn('display_name', 'text', (col) => col.notNull())
      .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
      .addCheckConstraint('users_login_not_blank', sql`btrim(login) <> ''`)
      .addCheckConstraint('users_display_name_not_blank', sql`btrim(display_name) <> ''`)
      .execute();

    await trx.schema
      .createTable('sessions')
      .addColumn('token_hash', 'bytea', (col) => col.primaryKey())
      .addColumn('user_id', 'integer', (col) =>
        col.notNull().references('users.id').onDelete('cascade'),
      )
      .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
      .addColumn('last_seen_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
      .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
      .execute();

    await trx.schema.createIndex('sessions_user_id_idx').on('sessions').column('user_id').execute();
    // Истёкшие сессии удаляются при входе: индекс по сроку.
    await trx.schema
      .createIndex('sessions_expires_at_idx')
      .on('sessions')
      .column('expires_at')
      .execute();
  });
}
