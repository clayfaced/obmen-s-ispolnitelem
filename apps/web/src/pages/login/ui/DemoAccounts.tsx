import type { DemoAccountsResponse } from '@obmen/contracts';
import { UserRoundIcon } from 'lucide-react';
import { useId } from 'react';
import { roleLabels } from '@/shared/config/roles';
import { Button } from '@/shared/ui/button';

type DemoAccount = DemoAccountsResponse['accounts'][number];

/**
 * Демо-профиль: учётные записи, которые заполняют форму входа одним нажатием. Отделены от формы
 * линией листа и подписью 12 px приглушёнными чернилами, как группы рельсы (DESIGN.md).
 */
export function DemoAccounts({
  accounts,
  onPick,
}: {
  accounts: DemoAccount[];
  onPick: (account: DemoAccount) => void;
}) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 border-t pt-4">
      <h2 id={headingId} className="type-label text-muted-foreground">
        Демо-доступ
      </h2>
      <ul className="-mx-2 flex flex-col gap-0.5" aria-label="Демо-доступ">
        {accounts.map((account) => (
          <li key={account.login}>
            <Button
              type="button"
              variant="ghost"
              className="w-full justify-start"
              onClick={() => onPick(account)}
            >
              <UserRoundIcon data-icon="inline-start" />
              {account.displayName}
              <span className="ml-auto text-muted-foreground">{roleLabels[account.role]}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
