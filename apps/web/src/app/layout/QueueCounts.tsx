import { useQuery } from '@tanstack/react-query';
import { MailWarningIcon } from 'lucide-react';
import { operatorCountersQuery } from '@/shared/api';
import { Badge } from '@/shared/ui/badge';

/**
 * Счётчики у пункта «Очередь»: задания в очереди и неразобранные сообщения. Ноль не показывается.
 * Своей страницы у неразобранных сообщений пока нет, поэтому их счётчик стоит здесь же.
 */
export function QueueCounts() {
  const counters = useQuery(operatorCountersQuery);
  const queue = counters.data?.queue ?? 0;
  const unparsed = counters.data?.unparsedMessages ?? 0;
  return (
    <>
      {queue > 0 && (
        <Badge variant="destructive" className="tabular-nums" title="Заданий в очереди">
          <span className="sr-only">Заданий в очереди: </span>
          {queue}
        </Badge>
      )}
      {unparsed > 0 && (
        <Badge variant="outline" className="tabular-nums" title="Неразобранные сообщения">
          <MailWarningIcon data-icon="inline-start" aria-hidden />
          <span className="sr-only">Неразобранные сообщения: </span>
          {unparsed}
        </Badge>
      )}
    </>
  );
}
