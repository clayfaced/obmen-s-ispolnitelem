import { expect, type Page } from '@playwright/test';
import type { DemoAccount } from './accounts.js';

/** Вход со страницы входа кнопкой демо-доступа. Признак входа — навигация «Разделы». */
export async function signIn(page: Page, account: DemoAccount): Promise<void> {
  await page.goto('/');
  await page
    .getByRole('list', { name: 'Демо-доступ' })
    .getByRole('button', { name: account.name })
    .click();
  await page.getByRole('button', { name: 'Войти' }).click();
  await expect(page.getByRole('navigation', { name: 'Разделы' })).toBeVisible();
}

/** Пункт навигации «Разделы»; у пунктов со счётчиком число входит в имя ссылки. */
export function section(page: Page, label: string) {
  return page
    .getByRole('navigation', { name: 'Разделы' })
    .getByRole('link', { name: new RegExp(`^${label}`) });
}

/** Номер задания так, как его пишет интерфейс. */
export const taskNumber = (number: number) => `№ ${number}`;
