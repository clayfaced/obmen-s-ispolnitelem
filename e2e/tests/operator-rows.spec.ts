import { expect, type Locator, type Page, test } from '@playwright/test';
import { mironov } from '../support/accounts.js';
import { section, signIn } from '../support/ui.js';

/**
 * Строки журнала действий, неразобранных сообщений и несовпадений сверки раскрываются кнопкой
 * в первой ячейке. Строки берутся из демо-данных: в них есть записи журнала, сообщения
 * и запуски сверки с расхождениями.
 */
test.describe('оператор раскрывает строку таблицы с клавиатуры', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page, mironov);
  });

  test('журнал действий', async ({ page }) => {
    await section(page, 'Журнал действий').click();
    await expectEnterKeepsFocus(page, page.getByRole('table', { name: 'Журнал действий' }));
  });

  test('неразобранные сообщения', async ({ page }) => {
    await section(page, 'Неразобранные сообщения').click();
    await page
      .getByRole('navigation', { name: 'Фильтр сообщений' })
      .getByRole('link', { name: 'Все', exact: true })
      .click();
    await expectEnterKeepsFocus(
      page,
      page.getByRole('table', { name: 'Неразобранные сообщения: Все' }),
    );
  });

  test('запуск сверки', async ({ page }) => {
    const response = await page.request.get('/api/operator/reconciliations?size=100');
    await expect(response).toBeOK();
    const { items } = (await response.json()) as { items: { id: string; discrepancies: number }[] };
    const run = items.find((item) => item.discrepancies > 0);
    if (run === undefined) throw new Error('В демо-данных нет запуска сверки с расхождениями');

    await page.goto(`/operator/reconciliation/${run.id}`);
    await expectEnterKeepsFocus(page, page.getByRole('table', { name: 'Несовпадения сверки' }));
  });
});

/**
 * Enter на кнопке раскрытия первой строки раскрывает её, второй Enter сворачивает. Фокус всё
 * время на кнопке: если столбцы таблицы создаются заново при раскрытии, фокус уходит в body.
 */
async function expectEnterKeepsFocus(page: Page, table: Locator) {
  // После смены фильтра таблица сразу носит новое имя, а строки ещё прежние (`aria-busy`): кнопку
  // первой строки берём, когда пришли строки нового списка, иначе Enter раскроет ушедшую строку.
  await expect(table).toHaveAttribute('aria-busy', 'false');
  const toggle = table.getByRole('row').nth(1).getByRole('button').first();
  await toggle.focus();

  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
}
