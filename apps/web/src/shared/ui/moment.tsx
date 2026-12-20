import {
  formatDateTime,
  formatPreciseDateTime,
  formatSince,
  formatWhen,
} from '@/shared/lib/format';

type MomentProps = ({ at: string; precise?: boolean } | { since: string }) & {
  /** «Сейчас», от которого момент сегодняшний или другого дня; по умолчанию — часы браузера. */
  now?: Date;
};

/**
 * Момент внутри фразы с предлогом, как части текста от API: `at` — «в 12:03»,
 * «18 декабря в 12:03», с `precise` — с секундами («в 12:03:15»); `since` — «с 12:03»,
 * «с 18 декабря, 12:03». Пояс — браузера, полная дата — в подсказке.
 */
export function Moment(props: MomentProps) {
  const iso = 'at' in props ? props.at : props.since;
  const precise = 'at' in props && props.precise === true;
  const text =
    'at' in props ? formatWhen(props.at, props.now, precise) : formatSince(props.since, props.now);
  return (
    <time dateTime={iso} title={precise ? formatPreciseDateTime(iso) : formatDateTime(iso)}>
      {text}
    </time>
  );
}
