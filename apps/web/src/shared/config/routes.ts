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
    newTask: '/initiator/new-task',
    /** Карточка задания: адрес — {@link initiatorTaskPath}. */
    task: '/initiator/tasks/:number',
    report: '/initiator/report',
  },
  operator: {
    root: '/operator',
    queue: '/operator/queue',
    tasks: '/operator/tasks',
    /** Карточка задания: адрес — {@link operatorTaskPath}. */
    task: '/operator/tasks/:number',
  },
} as const;

/** Стартовая страница роли: «Мои задания» у инициатора, «Очередь оператора» у оператора. */
export function homePathFor(role: Role): string {
  return role === 'initiator' ? routes.initiator.tasks : routes.operator.queue;
}

/** Карточка задания инициатора: «/initiator/tasks/1024». */
export function initiatorTaskPath(number: number): string {
  return `${routes.initiator.tasks}/${number}`;
}

/** Карточка задания оператора: «/operator/tasks/1024». */
export function operatorTaskPath(number: number): string {
  return `${routes.operator.tasks}/${number}`;
}
