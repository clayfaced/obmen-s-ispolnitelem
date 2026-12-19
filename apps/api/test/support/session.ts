import type { INestApplication } from '@nestjs/common';
import { DEMO_PASSWORD } from '../../src/auth/demo-accounts.js';
import { http } from './http.js';

/**
 * Логины демо-учётных записей для проверок: два инициатора (для чужих заданий) и два оператора
 * (для одновременных действий). Все пять записей — `DEMO_ACCOUNTS` в `src/auth/demo-accounts.ts`.
 */
export const DEMO_LOGINS = {
  initiator: 'sokolova',
  otherInitiator: 'lebedev',
  operator: 'mironov',
  otherOperator: 'belova',
} as const;

/**
 * Входит демо-учётной записью и возвращает значение заголовка `Cookie` с сессией:
 * `http(app).get('/api/...').set('Cookie', cookie)`.
 */
export async function signIn(app: INestApplication, login: string): Promise<string> {
  const response = await http(app).post('/api/auth/login').send({ login, password: DEMO_PASSWORD });
  if (response.status !== 200) {
    throw new Error(`Вход ${login} не удался: ${response.status} ${JSON.stringify(response.body)}`);
  }
  return sessionCookie(response.headers['set-cookie']);
}

/** Пара `имя=значение` cookie сессии из заголовков `Set-Cookie` ответа на вход. */
export function sessionCookie(setCookie: string | string[] | undefined): string {
  const headers = typeof setCookie === 'string' ? [setCookie] : (setCookie ?? []);
  const header = headers.find((value) => value.startsWith('obmen_session='));
  if (header === undefined) throw new Error('В ответе нет cookie сессии');
  return header.split(';')[0] ?? '';
}
