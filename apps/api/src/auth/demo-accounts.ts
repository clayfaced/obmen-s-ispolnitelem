import type { DemoAccountsResponse } from '@obmen/contracts';
import { sql } from 'kysely';
import type { Database } from '../db/database.js';
import { hashPassword } from './password.js';

/** Пароль всех демо-учётных записей; он же указан в README. */
export const DEMO_PASSWORD = 'demo';

/** Демо-учётные записи: три инициатора и два оператора, имена вымышленные. */
export const DEMO_ACCOUNTS: DemoAccountsResponse['accounts'] = [
  { login: 'sokolova', displayName: 'Анна Соколова', role: 'initiator' },
  { login: 'lebedev', displayName: 'Игорь Лебедев', role: 'initiator' },
  { login: 'kovaleva', displayName: 'Марина Ковалёва', role: 'initiator' },
  { login: 'mironov', displayName: 'Олег Миронов', role: 'operator' },
  { login: 'belova', displayName: 'Татьяна Белова', role: 'operator' },
];

/**
 * Заполняет демо-учётные записи, если пользователей ещё нет. Запускается в `migrate` после
 * миграций. Повторный запуск ничего не меняет. Возвращает число созданных записей.
 */
export async function seedDemoAccounts(db: Database): Promise<number> {
  const existing = await db
    .selectFrom('users')
    .select(sql<number>`1`.as('one'))
    .limit(1)
    .executeTakeFirst();
  if (existing !== undefined) return 0;

  // По очереди: каждый хеш scrypt занимает 32 МиБ памяти.
  const rows = [];
  for (const account of DEMO_ACCOUNTS) {
    rows.push({
      login: account.login,
      display_name: account.displayName,
      role: account.role,
      password_hash: await hashPassword(DEMO_PASSWORD),
    });
  }
  const inserted = await db
    .insertInto('users')
    .values(rows)
    .onConflict((oc) => oc.column('login').doNothing())
    .returning('id')
    .execute();
  return inserted.length;
}
