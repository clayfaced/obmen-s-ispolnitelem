import type { Role } from '@obmen/contracts';
import {
  ClipboardListIcon,
  FileCheckIcon,
  InboxIcon,
  ListIcon,
  type LucideIcon,
  PlusIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { routes } from '@/shared/config/routes';
import { NeedsActionCount } from './NeedsActionCount';
import { QueueCounts } from './QueueCounts';

export interface NavigationItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Счётчик рядом с подписью: компонент сам загружает и опрашивает своё число. */
  counter?: ComponentType;
}

/** Пункты навигации каждой роли по порядку. Новая страница роли добавляет свой пункт сюда. */
export const roleNavigation: Record<Role, NavigationItem[]> = {
  initiator: [
    {
      to: routes.initiator.tasks,
      label: 'Мои задания',
      icon: ClipboardListIcon,
      counter: NeedsActionCount,
    },
    { to: routes.initiator.newTask, label: 'Новое задание', icon: PlusIcon },
    { to: routes.initiator.report, label: 'Отчёт', icon: FileCheckIcon },
  ],
  operator: [
    { to: routes.operator.queue, label: 'Очередь', icon: InboxIcon, counter: QueueCounts },
    { to: routes.operator.tasks, label: 'Все задания', icon: ListIcon },
  ],
};
