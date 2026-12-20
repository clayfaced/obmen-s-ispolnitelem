import { cn } from 'cn';
import { FilePenLineIcon } from 'lucide-react';
import { Link } from 'react-router';
import { correctedTaskPath } from '@/shared/config/routes';
import { formatTaskNumber } from '@/shared/lib/format';
import { buttonVariants } from '@/shared/ui/button';

interface CreateCorrectedLinkProps {
  /** Номер отклонённого задания, которое заменит исправленное. */
  number: number;
  /** Главное действие карточки — крупно; в строке списка — маленькая кнопка с рамкой. */
  prominent?: boolean;
  className?: string;
}

/**
 * «Создать исправленное» (ADR-0011): ссылка на форму нового задания, заполненную данными
 * отклонённого. Ставится только у своего задания «Отклонено» без замены — там, где
 * `actionRequired`. Номер задания — в имени ссылки для экранного диктора: в списке их несколько.
 */
export function CreateCorrectedLink({
  number,
  prominent = false,
  className,
}: CreateCorrectedLinkProps) {
  return (
    <Link
      to={correctedTaskPath(number)}
      className={cn(
        buttonVariants(prominent ? { size: 'lg' } : { variant: 'outline', size: 'xs' }),
        className,
      )}
    >
      <FilePenLineIcon data-icon="inline-start" aria-hidden />
      Создать исправленное
      <span className="sr-only"> вместо {formatTaskNumber(number)}</span>
    </Link>
  );
}
