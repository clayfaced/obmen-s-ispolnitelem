import type { Role } from '@obmen/contracts';

/**
 * Адреса страниц. Страницы каждой роли живут под своим префиксом: `/initiator/…`, `/operator/…`.
 * Новая страница — адрес здесь, маршрут в `app/routing/AppRoutes.tsx`, пункт навигации —
 * в `app/layout/role-navigation.ts`, если он нужен.
 */
export const routes = {
  login: '/login',
  initiator: {
    root: '/initiator',
    tasks: '/initiator/tasks',
  },
  operator: {
    root: '/operator',
    queue: '/operator/queue',
  },
} as const;

/** Стартовая страница роли: «Мои задания» у инициатора, «Очередь оператора» у оператора. */
export function homePathFor(role: Role): string {
  return role === 'initiator' ? routes.initiator.tasks : routes.operator.queue;
}
