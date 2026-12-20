import { cn } from 'cn';
import { Link } from 'react-router';
import { buttonVariants } from '@/shared/ui/button';

/** Карточки нет: номер не тот, задания нет или оно чужое. Ссылка — к списку заданий роли. */
export function TaskNotFound({ backTo, backLabel }: { backTo: string; backLabel: string }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <h1 className="type-page-title font-semibold">Задание не найдено</h1>
      {/* cn сливает классы: без него `border-transparent` основы перебивает рамку варианта. */}
      <Link to={backTo} className={cn(buttonVariants({ variant: 'secondary' }))}>
        {backLabel}
      </Link>
    </div>
  );
}
