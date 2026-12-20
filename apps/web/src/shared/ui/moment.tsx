import { formatDateTime, formatSince, formatWhen } from '@/shared/lib/format';

type MomentProps = ({ at: string } | { since: string }) & {
  /** «Сейчас», от которого момент сегодняшний или другого дня; по умолчанию — часы браузера. */
  now?: Date;
};

/**
 * Момент внутри фразы с предлогом, как части текста от API: `at` — «в 12:03»,
 * «18 декабря в 12:03»; `since` — «с 12:03», «с 18 декабря, 12:03». Пояс — браузера,
 * полная дата — в подсказке.
 */
export function Moment(props: MomentProps) {
  const iso = 'at' in props ? props.at : props.since;
  const text =
    'at' in props ? formatWhen(props.at, props.now) : formatSince(props.since, props.now);
  return (
    <time dateTime={iso} title={formatDateTime(iso)}>
      {text}
    </time>
  );
}
