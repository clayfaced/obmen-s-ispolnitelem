import type { ComponentProps } from 'react';
import { Link, useLocation } from 'react-router';
import { operatorTaskPath } from '@/shared/config/routes';
import { backToState } from '@/shared/lib/back-to';

/**
 * Ссылка в карточку оператора, после которой «назад» карточки ведёт обратно на эту страницу
 * с теми же параметрами (F53). `backLabel` — подпись «назад»: «Ко всем заданиям».
 */
export function OperatorTaskLink({
  number,
  backLabel,
  ...props
}: Omit<ComponentProps<typeof Link>, 'to' | 'state'> & { number: number; backLabel: string }) {
  const location = useLocation();
  return <Link to={operatorTaskPath(number)} state={backToState(location, backLabel)} {...props} />;
}
