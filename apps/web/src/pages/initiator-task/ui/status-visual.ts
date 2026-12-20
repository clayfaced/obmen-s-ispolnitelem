import type { TaskStatus } from '@obmen/contracts';
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  HourglassIcon,
  type LucideIcon,
  SendIcon,
} from 'lucide-react';

/**
 * Значок и цвет статуса в блоке статуса карточки. Значок повторяет цвет, чтобы статус читался
 * не только цветом; зелёное — только «Выполнено» (ADR-0004). У «Закрыто без подтверждения» —
 * значок незавершённости, а не «архив»: исход неизвестен.
 */
export const STATUS_VISUAL: Record<TaskStatus, { icon: LucideIcon; tone: string }> = {
  sending: { icon: SendIcon, tone: 'text-foreground' },
  accepted: { icon: HourglassIcon, tone: 'text-foreground' },
  done: { icon: CircleCheckIcon, tone: 'text-success' },
  rejected: { icon: CircleXIcon, tone: 'text-destructive' },
  closed: { icon: CircleDashedIcon, tone: 'text-muted-foreground' },
};
