import type { TaskStatus } from '@obmen/contracts';
import type { VariantProps } from 'class-variance-authority';
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  HourglassIcon,
  type LucideIcon,
  SendIcon,
} from 'lucide-react';
import type { badgeVariants } from '@/shared/ui/badge';

interface TaskStatusVisual {
  /** Отметка статуса в таблицах. */
  badge: VariantProps<typeof badgeVariants>['variant'];
  /** Значок статуса в карточке. */
  icon: LucideIcon;
  /** Цвет значка в карточке. */
  tone: string;
  /** Точка перед статусом в строке очереди: тише причины рядом. */
  dot: string;
}

/**
 * Как выглядит статус задания — одной таблицей для всех мест (ADR-0004): зелёное — только
 * «Выполнено», красное — «Отклонено», серое — «Закрыто без подтверждения», «Передаётся»
 * и «Принято исполнителем» нейтральные. Значок повторяет цвет, чтобы статус читался не только
 * цветом. У «Закрыто без подтверждения» — значок незавершённости, а не «архив»: исход неизвестен.
 */
export const TASK_STATUS_VISUAL: Record<TaskStatus, TaskStatusVisual> = {
  sending: {
    badge: 'outline',
    icon: SendIcon,
    tone: 'text-foreground',
    dot: 'border border-muted-foreground',
  },
  accepted: {
    badge: 'outline',
    icon: HourglassIcon,
    tone: 'text-foreground',
    dot: 'border border-muted-foreground',
  },
  done: { badge: 'success', icon: CircleCheckIcon, tone: 'text-success', dot: 'bg-success' },
  rejected: {
    badge: 'destructive',
    icon: CircleXIcon,
    tone: 'text-destructive',
    dot: 'bg-destructive',
  },
  closed: {
    badge: 'secondary',
    icon: CircleDashedIcon,
    tone: 'text-muted-foreground',
    dot: 'bg-muted-foreground',
  },
};
