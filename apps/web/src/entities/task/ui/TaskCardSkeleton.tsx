import { cn } from 'cn';
import { Skeleton } from '@/shared/ui/skeleton';

/** Заготовка карточки задания на первую загрузку: заголовок и три блока. */
export function TaskCardSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn('flex flex-col gap-4', className)} aria-busy="true">
      <Skeleton className="h-7 w-64" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}
