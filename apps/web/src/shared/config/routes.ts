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
    unparsedMessages: '/operator/unparsed-messages',
    audit: '/operator/audit',
    /** «Сверка»: запуск за период. */
    reconciliation: '/operator/reconciliation',
    /** Страница запуска сверки: адрес — {@link reconciliationRunPath}. */
    reconciliationRun: '/operator/reconciliation/:id',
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

/** Параметр формы «Новое задание»: номер отклонённого задания, которое заменит исправленное. */
export const REPLACES_PARAM = 'replaces';

/**
 * «Создать исправленное» (ADR-0011): форма нового задания, заполненная данными отклонённого,
 * — «/initiator/new-task?replaces=4165».
 */
export function correctedTaskPath(replacedNumber: number): string {
  return `${routes.initiator.newTask}?${REPLACES_PARAM}=${replacedNumber}`;
}

/** Карточка задания оператора: «/operator/tasks/1024». */
export function operatorTaskPath(number: number): string {
  return `${routes.operator.tasks}/${number}`;
}

/**
 * Неразобранное сообщение на своей странице, раскрытое, с «Отметить разобранным»:
 * «/operator/unparsed-messages?state=all&message=7». Так к нему переходят из журнала обмена.
 */
export function unparsedMessagePath(id: string): string {
  return `${routes.operator.unparsedMessages}?state=all&message=${encodeURIComponent(id)}`;
}

/** Страница запуска сверки: «/operator/reconciliation/12». */
export function reconciliationRunPath(id: string): string {
  return `${routes.operator.reconciliation}/${encodeURIComponent(id)}`;
}

/** Параметр страницы запуска: запись очереди расхождения, которое раскрыть сразу. */
export const RECORD_PARAM = 'record';

/**
 * Страница запуска сверки с раскрытым расхождением — тем, что стоит за записью очереди:
 * «/operator/reconciliation/12?record=40». Так из очереди и карточки попадают к разбору.
 */
export function reconciliationRecordPath(runId: string, recordId: string): string {
  return `${reconciliationRunPath(runId)}?${RECORD_PARAM}=${encodeURIComponent(recordId)}`;
}
