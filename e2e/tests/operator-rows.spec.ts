import { expect, type Locator, type Page, test } from '@playwright/test';

/** Демо-оператор (`apps/api/src/auth/demo-accounts.ts`). */
const DEMO_OPERATOR = 'Олег Миронов';

/**
 * Строки журнала действий, неразобранных сообщений и несовпадений сверки раскрываются кнопкой
 * в первой ячейке. Строки берутся из демо-данных: в них есть записи журнала, сообщения
 * и запуски сверки с расхождениями.
 */
test.describe('оператор раскрывает строку таблицы с клавиатуры', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page
      .getByRole('list', { name: 'Демо-доступ' })
      .getByRole('button', { name: DEMO_OPERATOR })
      .click();
    await page.getByRole('button', { name: 'Войти' }).click();
    await expect(page.getByRole('navigation', { name: 'Разделы' })).toBeVisible();
  });

  test('журнал действий', async ({ page }) => {
    await page
      .getByRole('navigation', { name: 'Разделы' })
      .getByRole('link', { name: 'Журнал действий' })
      .click();
    await expectEnterKeepsFocus(page, page.getByRole('table', { name: 'Журнал действий' }));
  });

  test('неразобранные сообщения', async ({ page }) => {
    await page
      .getByRole('navigation', { name: 'Разделы' })
      .getByRole('link', { name: /^Неразобранные сообщения/ })
      .click();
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
  const toggle = table.getByRole('row').nth(1).getByRole('button').first();
  await toggle.focus();

  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(toggle).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
}
