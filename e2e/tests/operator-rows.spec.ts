import type { Locator, Page } from '@playwright/test';
import { lebedev, mironov } from '../support/accounts.js';
import { expect, test } from '../support/fixtures.js';
import { acceptedTask, enableBeforeExecution, taskWithFault } from '../support/scenario-tasks.js';
import { answeredWithinMs, doneWithinMs } from '../support/stand.js';
import { section, signIn } from '../support/ui.js';

/**
 * Строки журнала действий, неразобранных сообщений и несовпадений сверки раскрываются кнопкой
 * в первой ячейке. Строку каждый сценарий готовит сам: создание задания пишет запись в журнал
 * действий, испорченное сообщение исполнителя становится неразобранным, сверка за момент создания
 * задания, о выплате по которому мы не знаем, находит несовпадение.
 */
test.describe('оператор раскрывает строку таблицы с клавиатуры', () => {
  test('журнал действий', async ({ page, emulator, apiAs }) => {
    await acceptedTask(await apiAs(lebedev), emulator, 'строка журнала действий');

    await signIn(page, mironov);
    await section(page, 'Журнал действий').click();
    await expectEnterKeepsFocus(page, page.getByRole('table', { name: 'Журнал действий' }));
  });

  test('неразобранные сообщения', async ({ page, emulator, apiAs }) => {
    const rules = await emulator.rules();
    const messageTimeout = doneWithinMs(rules.executionDelaySeconds);
    test.setTimeout(messageTimeout + 60_000);
    const operator = await apiAs(mironov);
    // Одно сообщение исполнителя после исполнения уходит испорченным: приложение его не разберёт.
    const task = await taskWithFault(
      { initiator: await apiAs(lebedev), operator, emulator },
      'неразобранное сообщение',
      { kind: 'garbled_message', count: 1 },
    );
    await expect
      .poll(async () => (await operator.unparsedMessagesOf(task.number)).length, {
        timeout: messageTimeout,
      })
      .toBeGreaterThan(0);

    try {
      await signIn(page, mironov);
      await section(page, 'Неразобранные сообщения').click();
      await page
        .getByRole('navigation', { name: 'Фильтр сообщений' })
        .getByRole('link', { name: 'Все', exact: true })
        .click();
      await expectEnterKeepsFocus(
        page,
        page.getByRole('table', { name: 'Неразобранные сообщения: Все' }),
      );
    } finally {
      // Своё сообщение сценарий разбирает сам: счётчик неразобранного на стенде не растёт.
      for (const message of await operator.unparsedMessagesOf(task.number)) {
        if (message.resolution === null) {
          await operator.resolveUnparsedMessage(message.id, 'Сквозная проверка: испорчено сбоем');
        }
      }
    }
  });

  test('запуск сверки', async ({ page, emulator, apiAs }) => {
    const rules = await emulator.rules();
    test.setTimeout(doneWithinMs(rules.executionDelaySeconds) + 60_000);
    const operator = await apiAs(mironov);
    const task = await acceptedTask(await apiAs(lebedev), emulator, 'несовпадение сверки');
    const { operationKey } = await operator.operatorTask(task.number);

    // После квитанции исполнитель для этой операции недоступен: результат не придёт ни
    // сообщением, ни ответом на запрос состояния. Исполнит он её всё равно — это узнает сверка.
    await expect
      .poll(async () => (await operator.operatorTask(task.number)).status, {
        timeout: answeredWithinMs(),
      })
      .toBe('accepted');
    await enableBeforeExecution(emulator, operationKey, { kind: 'unavailable' });
    await expect
      .poll(async () => (await emulator.operation(operationKey))?.state, {
        timeout: doneWithinMs(rules.executionDelaySeconds),
      })
      .toBe('executed');

    // Период — миллисекунда вокруг создания задания: сверка не трогает задания соседних сценариев.
    const createdAt = Date.parse(task.createdAt);
    const run = await operator.reconcile({
      from: new Date(createdAt - 1).toISOString(),
      to: new Date(createdAt + 1).toISOString(),
    });
    expect(run.mismatches.map((mismatch) => mismatch.taskNumber)).toContain(task.number);

    await signIn(page, mironov);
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
