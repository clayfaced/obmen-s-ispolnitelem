import { useQuery } from '@tanstack/react-query';
import { operatorCountersQuery } from '@/shared/api';
import { Badge } from '@/shared/ui/badge';

/**
 * Счётчик у пункта «Неразобранные сообщения»: сообщения, которые приложение не разобрало,
 * а оператор ещё не отметил разобранными. Ноль не показывается.
 */
export function UnparsedCount() {
  const counters = useQuery(operatorCountersQuery);
  const unparsed = counters.data?.unparsedMessages ?? 0;
  if (unparsed === 0) return null;
  return (
    <Badge variant="outline" className="tabular-nums" title="Не разобраны">
      <span className="sr-only">Не разобраны: </span>
      {unparsed}
    </Badge>
  );
}
