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
  /** Цвет слова статуса в тексте: чернила исхода, а не цвет значка — контраст 4,5:1. */
  text: string;
  /**
   * Пройденная станция статуса на пути задания: исход закрашен цветом статуса, «Закрыто без
   * подтверждения» — пунктирный круг (исход неизвестен); до исхода — чернилами.
   */
  station: string;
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
    text: 'text-foreground',
    dot: 'border border-muted-foreground',
    station: 'border-foreground bg-foreground',
  },
  accepted: {
    badge: 'outline',
    icon: HourglassIcon,
    tone: 'text-foreground',
    text: 'text-foreground',
    dot: 'border border-muted-foreground',
    station: 'border-foreground bg-foreground',
  },
  done: {
    badge: 'success',
    icon: CircleCheckIcon,
    tone: 'text-success',
    text: 'text-success-ink',
    dot: 'bg-success',
    station: 'border-success bg-success',
  },
  rejected: {
    badge: 'destructive',
    icon: CircleXIcon,
    tone: 'text-destructive',
    text: 'text-destructive-ink',
    dot: 'bg-destructive',
    station: 'border-destructive bg-destructive',
  },
  closed: {
    badge: 'secondary',
    icon: CircleDashedIcon,
    tone: 'text-muted-foreground',
    text: 'text-closed-ink',
    dot: 'bg-muted-foreground',
    station: 'border-dashed border-closed-ink bg-card',
  },
};
