import type { DemoAccountsResponse } from '@obmen/contracts';
import { UserRoundIcon } from 'lucide-react';
import { roleLabels } from '@/shared/config/roles';
import { Button } from '@/shared/ui/button';
import { FieldSeparator } from '@/shared/ui/field';

type DemoAccount = DemoAccountsResponse['accounts'][number];

/** Демо-профиль: учётные записи, которые заполняют форму входа одним нажатием. */
export function DemoAccounts({
  accounts,
  onPick,
}: {
  accounts: DemoAccount[];
  onPick: (account: DemoAccount) => void;
}) {
  return (
    <>
      <FieldSeparator>Демо-доступ</FieldSeparator>
      <ul className="flex flex-col gap-1" aria-label="Демо-доступ">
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
    </>
  );
}
