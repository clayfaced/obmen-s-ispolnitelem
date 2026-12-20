import { useQuery } from '@tanstack/react-query';
import { operatorCountersQuery } from '@/shared/api';
import { Badge } from '@/shared/ui/badge';

/** Счётчик у пункта «Очередь»: задания в очереди, каждое один раз. Ноль не показывается. */
export function QueueCount() {
  const counters = useQuery(operatorCountersQuery);
  const queue = counters.data?.queue ?? 0;
  if (queue === 0) return null;
  return (
    <Badge variant="destructive" className="tabular-nums" title="Заданий в очереди">
      <span className="sr-only">Заданий в очереди: </span>
      {queue}
    </Badge>
  );
}
