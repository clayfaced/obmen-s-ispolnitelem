import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { SessionUser } from '@obmen/contracts';
import { sql } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import { SETTINGS } from '../settings/settings.module.js';
import type { Settings } from '../settings/settings.js';
import { hashPassword, verifyPassword } from './password.js';

/**
 * Пользователи и сессии в PostgreSQL. Токен сессии живёт только в cookie, в БД — его SHA-256.
 * Сессия скользящая: каждое обращение продлевает её на `session.idleTimeoutSeconds`.
 */
@Injectable()
export class SessionsService {
  /** Хеш для несуществующего логина: проверка пароля занимает то же время, что и для настоящего. */
  private readonly unknownUserHash = hashPassword('нет такого пользователя');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  /** Пользователь по логину и паролю или `undefined`, если не подошло одно из двух. */
  async verifyCredentials(login: string, password: string): Promise<SessionUser | undefined> {
    const user = await this.db
      .selectFrom('users')
      .select(['id', 'login', 'display_name', 'role', 'password_hash'])
      .where('login', '=', login)
      .executeTakeFirst();
    const valid = await verifyPassword(
      password,
      user?.password_hash ?? (await this.unknownUserHash),
    );
    return user !== undefined && valid ? toSessionUser(user) : undefined;
  }

  /** Новая сессия пользователя; возвращает токен для cookie. Заодно удаляет истёкшие сессии. */
  async open(userId: number): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.db
      .deleteFrom('sessions')
      .where('expires_at', '<=', sql<Date>`now()`)
      .execute();
    await this.db
      .insertInto('sessions')
      .values({ token_hash: hashToken(token), user_id: userId, expires_at: this.expiresAt() })
      .execute();
    return token;
  }

  /**
   * Пользователь действующей сессии; сессия продлевается. Истёкшая или удалённая — `undefined`.
   * Проверка и продление — один запрос, поэтому сессию нельзя продлить после истечения.
   */
  async touch(token: string | undefined): Promise<SessionUser | undefined> {
    if (token === undefined) return undefined;
    const user = await this.db
      .updateTable('sessions')
      .set({ last_seen_at: sql<Date>`now()`, expires_at: this.expiresAt() })
      .from('users')
      .whereRef('users.id', '=', 'sessions.user_id')
      .where('sessions.token_hash', '=', hashToken(token))
      .where('sessions.expires_at', '>', sql<Date>`now()`)
      .returning(['users.id', 'users.login', 'users.display_name', 'users.role'])
      .executeTakeFirst();
    return user === undefined ? undefined : toSessionUser(user);
  }

  /** Выход: сессия удаляется, токен больше не действует. */
  async close(token: string | undefined): Promise<void> {
    if (token === undefined) return;
    await this.db.deleteFrom('sessions').where('token_hash', '=', hashToken(token)).execute();
  }

  private expiresAt() {
    return sql<Date>`now() + make_interval(secs => ${this.settings.session.idleTimeoutSeconds})`;
  }
}

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

function toSessionUser(row: {
  id: number;
  login: string;
  display_name: string;
  role: SessionUser['role'];
}): SessionUser {
  return { id: row.id, login: row.login, displayName: row.display_name, role: row.role };
}
