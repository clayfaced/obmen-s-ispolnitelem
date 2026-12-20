import type { Role } from '@obmen/contracts';
import {
  ClipboardListIcon,
  FileCheckIcon,
  InboxIcon,
  ListIcon,
  type LucideIcon,
  MailWarningIcon,
  PlusIcon,
  ScaleIcon,
  ScrollTextIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import { routes } from '@/shared/config/routes';
import { NeedsActionCount } from './NeedsActionCount';
import { QueueCount } from './QueueCount';
import { UnparsedCount } from './UnparsedCount';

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
    { to: routes.initiator.report, label: 'Отчёт о выполнении', icon: FileCheckIcon },
  ],
  operator: [
    { to: routes.operator.queue, label: 'Очередь', icon: InboxIcon, counter: QueueCount },
    { to: routes.operator.tasks, label: 'Все задания', icon: ListIcon },
    {
      to: routes.operator.unparsedMessages,
      label: 'Неразобранные сообщения',
      icon: MailWarningIcon,
      counter: UnparsedCount,
    },
    { to: routes.operator.reconciliation, label: 'Сверка', icon: ScaleIcon },
    { to: routes.operator.audit, label: 'Журнал действий', icon: ScrollTextIcon },
  ],
};
