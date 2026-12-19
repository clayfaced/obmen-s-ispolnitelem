import type { Request, Response } from 'express';

/** Имя cookie сессии. В нём только случайный токен; в БД — его хеш. */
export const SESSION_COOKIE = 'obmen_session';

/** Токен — 32 случайных байта в base64url. Остальное в cookie не принимается. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

export function readSessionToken(request: Request): string | undefined {
  const header = request.headers.cookie;
  if (header === undefined) return undefined;
  for (const pair of header.split(';')) {
    const separator = pair.indexOf('=');
    if (separator === -1 || pair.slice(0, separator).trim() !== SESSION_COOKIE) continue;
    const token = pair.slice(separator + 1).trim();
    return TOKEN_FORMAT.test(token) ? token : undefined;
  }
  return undefined;
}

/**
 * Cookie сессии: `HttpOnly`, `SameSite=Lax`, без срока — истечение решает сервер.
 * `Secure` ставится, только если запрос пришёл по HTTPS: на `http://localhost` его нет.
 */
export function setSessionCookie(request: Request, response: Response, token: string): void {
  response.cookie(SESSION_COOKIE, token, cookieOptions(request));
}

export function clearSessionCookie(request: Request, response: Response): void {
  response.clearCookie(SESSION_COOKIE, cookieOptions(request));
}

function cookieOptions(request: Request) {
  return { httpOnly: true, sameSite: 'lax', secure: request.secure, path: '/' } as const;
}
