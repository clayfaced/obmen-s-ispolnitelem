import { expect, test } from '@playwright/test';
import { mironov } from '../support/accounts.js';
import { section, signIn } from '../support/ui.js';

/**
 * «Все задания» с клавиатуры — по образцу очереди (вариант C этапа 6): у таблицы одна остановка
 * Tab, j/k и стрелки выбирают строку, Enter открывает карточку задания. Строки — демо-данные.
 */
test('оператор открывает задание из «Всех заданий» с клавиатуры', async ({ page }) => {
  await signIn(page, mironov);
  await section(page, 'Все задания').click();

  const table = page.getByRole('table', { name: 'Все задания' });
  const rows = table.getByRole('row');
  // Первая строка — заголовок; строк заданий на первой странице больше двух.
  await expect(rows.nth(3)).toBeVisible();
  const linkOf = (index: number) => rows.nth(index).getByRole('link');

  // Одна остановка Tab на всю таблицу — ссылка номера первой строки.
  await expect(table.locator('a[tabindex="0"]')).toHaveCount(1);
  await expect(linkOf(1)).toHaveAttribute('tabindex', '0');

  await linkOf(1).focus();
  await page.keyboard.press('j');
  await expect(linkOf(2)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(linkOf(3)).toBeFocused();
  await page.keyboard.press('k');
  await expect(linkOf(2)).toBeFocused();

  // Tab уходит из таблицы, Shift+Tab возвращает на выбранную строку.
  await page.keyboard.press('Tab');
  await expect(table.locator(':focus')).toHaveCount(0);
  await page.keyboard.press('Shift+Tab');
  await expect(linkOf(2)).toBeFocused();

  const number = (await linkOf(2).textContent()) ?? '';
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Задание ${number}`);
});
