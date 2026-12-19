import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Role, SessionUser } from '@obmen/contracts';
import type { Request } from 'express';

/**
 * Кто может вызвать маршрут. Каждый контроллер или обработчик объявляет доступ одним из
 * декораторов ниже; маршрут без объявления {@link AccessGuard} не пропускает (ошибка 500).
 */
export type Access = { kind: 'public' } | { kind: 'signed-in' } | { kind: 'role'; role: Role };

export const ACCESS_METADATA = 'obmen:access';

/** Без сессии: вход, список демо-доступов, проверки живости, сообщения исполнителя. */
export const Public = () => SetMetadata<string, Access>(ACCESS_METADATA, { kind: 'public' });

/** Любая роль, но с сессией: `GET /api/auth/me`. */
export const ForAnyRole = () => SetMetadata<string, Access>(ACCESS_METADATA, { kind: 'signed-in' });

/**
 * Группа маршрутов одной роли: без сессии — `401`, другая роль — `403`.
 * Ставится на контроллер: `@Controller('initiator/tasks') @ForRole('initiator')`.
 */
export const ForRole = (role: Role) =>
  SetMetadata<string, Access>(ACCESS_METADATA, { kind: 'role', role });

const sessionUsers = new WeakMap<Request, SessionUser>();

export function attachSessionUser(request: Request, user: SessionUser): void {
  sessionUsers.set(request, user);
}

/**
 * Пользователь сессии в обработчике: `@CurrentUser() user: SessionUser`.
 * Только на маршрутах с `@ForAnyRole()` или `@ForRole(...)`.
 */
export const CurrentUser = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const user = sessionUsers.get(context.switchToHttp().getRequest<Request>());
  if (user === undefined) {
    throw new Error('@CurrentUser() на маршруте без сессии: нужен @ForAnyRole() или @ForRole()');
  }
  return user;
});
