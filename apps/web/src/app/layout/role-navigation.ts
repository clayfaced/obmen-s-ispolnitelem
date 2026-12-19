import type { Role } from '@obmen/contracts';
import { ClipboardListIcon, InboxIcon, type LucideIcon } from 'lucide-react';
import { routes } from '@/shared/config/routes';

export interface NavigationItem {
  to: string;
  label: string;
  icon: LucideIcon;
}

/** Пункты навигации каждой роли по порядку. Новая страница роли добавляет свой пункт сюда. */
export const roleNavigation: Record<Role, NavigationItem[]> = {
  initiator: [{ to: routes.initiator.tasks, label: 'Мои задания', icon: ClipboardListIcon }],
  operator: [{ to: routes.operator.queue, label: 'Очередь', icon: InboxIcon }],
};
