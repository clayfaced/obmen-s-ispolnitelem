import { expect, type Page, test } from '@playwright/test';
import { EmulatorConsole, type ExecutorRules } from '../support/emulator-console.js';
import { doneWithinMs } from '../support/stand.js';

/** Демо-инициатор (`apps/api/src/auth/demo-accounts.ts`). */
const DEMO_INITIATOR = 'Анна Соколова';

test('инициатор создаёт задание и видит «Выполнено» с номером платёжного документа', async ({
  page,
  request,
}) => {
  const emulator = new EmulatorConsole(request);
  const rules = await emulator.rules();
  const doneTimeout = doneWithinMs(rules.executionDelaySeconds);
  test.setTimeout(doneTimeout + 30_000);

  await test.step('вход демо-инициатором со страницы входа', async () => {
    await page.goto('/');
    await page
      .getByRole('list', { name: 'Демо-доступ' })
      .getByRole('button', { name: DEMO_INITIATOR })
      .click();
    await page.getByRole('button', { name: 'Войти' }).click();
    await expect(page.getByRole('link', { name: 'Новое задание' })).toBeVisible();
  });

  const payout = await payoutTheExecutorAccepts(page, rules);

  await test.step('«Новое задание»: получатель, сумма ниже лимита, назначение', async () => {
    await page.getByRole('link', { name: 'Новое задание' }).click();
    await page.getByRole('combobox', { name: 'Получатель' }).fill(payout.recipientName);
    await page.getByRole('option', { name: payout.recipientName, exact: true }).click();
    await page.getByLabel('Сумма').fill(payout.amountText);
    await page.getByLabel('Назначение').fill(payout.purpose);
    await page.getByRole('button', { name: 'Создать задание' }).click();
  });

  // Заголовок карточки — «№ 1024 · Статус»; смену статуса при опросе объявляет живая область.
  const heading = page.getByRole('heading', { level: 1 });

  await test.step('после создания карточка показывает «Передаётся»', async () => {
    await expect(page).toHaveURL(/\/initiator\/tasks\/\d+$/);
    await expect(heading).toHaveText(/^№ \d+ · Передаётся$/);
  });

  await test.step('затем «Выполнено» с номером платёжного документа', async () => {
    await expect(heading).toHaveText(/^№ \d+ · Выполнено$/, { timeout: doneTimeout });
    await expect(page.getByRole('status', { name: 'Смена статуса' })).toHaveText(
      'Статус изменился: Выполнено',
    );

    const operations = await emulator.operationsWithPurpose(payout.purpose);
    expect(operations, 'исполнитель получил одну операцию').toHaveLength(1);
    const [operation] = operations;
    expect(operation, 'операция исполнена ровно один раз').toMatchObject({
      state: 'executed',
      executionCount: 1,
      amountKopecks: payout.amountKopecks,
    });
    const paymentDocument = operation?.result?.paymentDocumentNumber;
    expect(paymentDocument, 'исполнитель выдал номер платёжного документа').toBeTruthy();

    await expect(
      page
        .getByRole('list', { name: 'Хронология' })
        .getByRole('listitem')
        .filter({ hasText: 'Выплата произведена' }),
    ).toContainText(`платёжный документ ${paymentDocument}`);
  });
});

/**
 * Выплата, которую исполнитель примет: получатель не в списке заблокированных, сумма ниже
 * лимита. Сумма своя у каждого прогона, назначение — уникальное: повторный прогон на том же
 * стенде не упирается в «похожее задание» и находит свою операцию на пульте эмулятора.
 */
async function payoutTheExecutorAccepts(page: Page, rules: ExecutorRules) {
  return test.step('выплата, которую исполнитель примет', async () => {
    const response = await page.request.get('/api/recipients');
    await expect(response).toBeOK();
    const { items } = (await response.json()) as { items: { code: string; name: string }[] };
    const recipient = items.find(({ code }) => !rules.blockedRecipientCodes.includes(code));
    if (recipient === undefined) throw new Error('В справочнике нет незаблокированных получателей');

    const amountKopecks = 1_000_00 + (Date.now() % 1_000_000);
    expect(amountKopecks, 'сумма ниже лимита исполнителя').toBeLessThan(rules.amountLimitKopecks);

    return {
      recipientName: recipient.name,
      amountKopecks,
      amountText: `${Math.trunc(amountKopecks / 100)},${String(amountKopecks % 100).padStart(2, '0')}`,
      purpose: `Сквозная проверка ${new Date().toISOString()}`,
    };
  });
}
