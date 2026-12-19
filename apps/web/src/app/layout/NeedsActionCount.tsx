import { useQuery } from '@tanstack/react-query';
import { initiatorCountersQuery } from '@/shared/api';
import { Badge } from '@/shared/ui/badge';

/** Счётчик «Требуют моего действия» у пункта «Мои задания»; ноль не показывается. */
export function NeedsActionCount() {
  const counters = useQuery(initiatorCountersQuery);
  const count = counters.data?.needsAction ?? 0;
  if (count === 0) return null;
  return (
    <Badge variant="destructive" className="tabular-nums" title="Требуют моего действия">
      <span className="sr-only">Требуют моего действия: </span>
      {count}
    </Badge>
  );
}
