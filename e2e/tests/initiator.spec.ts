import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { kovaleva, lebedev, sokolova } from '../support/accounts.js';
import { expect, test } from '../support/fixtures.js';
import {
  acceptedAmountKopecks,
  acceptedRecipient,
  amountText,
  overLimitAmountKopecks,
  uniquePurpose,
} from '../support/payouts.js';
import { answeredWithinMs, doneWithinMs } from '../support/stand.js';
import { section, signIn, taskNumber } from '../support/ui.js';

/** Заголовок карточки инициатора — «№ 1024 · Статус». */
const cardHeading = (number: number | string, status: string) =>
  new RegExp(`^№ ${number} · ${status}$`);

test.describe('инициатор', () => {
  test('создаёт задание и видит «Выполнено» с номером платёжного документа', async ({
    page,
    emulator,
    apiAs,
  }) => {
    const rules = await emulator.rules();
    const doneTimeout = doneWithinMs(rules.executionDelaySeconds);
    test.setTimeout(doneTimeout + 30_000);

    const recipient = acceptedRecipient(await (await apiAs(sokolova)).recipients(), rules);
    const amountKopecks = acceptedAmountKopecks(rules);
    const purpose = uniquePurpose('создание');

    await signIn(page, sokolova);

    await test.step('«Новое задание»: получатель, сумма ниже лимита, назначение', async () => {
      await section(page, 'Новое задание').click();
      await page.getByRole('combobox', { name: 'Получатель' }).fill(recipient.name);
      await page.getByRole('option', { name: recipient.name, exact: true }).click();
      await page.getByLabel('Сумма').fill(amountText(amountKopecks));
      await page.getByLabel('Назначение').fill(purpose);
      await page.getByRole('button', { name: 'Создать задание' }).click();
    });

    // Смену статуса при опросе объявляет живая область.
    const heading = page.getByRole('heading', { level: 1 });

    await test.step('после создания карточка показывает «Передаётся»', async () => {
      await expect(page).toHaveURL(/\/initiator\/tasks\/\d+$/);
      await expect(heading).toHaveText(cardHeading('\\d+', 'Передаётся'));
    });

    await test.step('затем «Выполнено» с номером платёжного документа', async () => {
      await expect(heading).toHaveText(cardHeading('\\d+', 'Выполнено'), {
        timeout: doneTimeout,
      });
      await expect(page.getByRole('status', { name: 'Смена статуса' })).toHaveText(
        'Статус изменился: Выполнено',
      );

      const operations = await emulator.operationsWithPurpose(purpose);
      expect(operations, 'исполнитель получил одну операцию').toHaveLength(1);
      const [operation] = operations;
      expect(operation, 'операция исполнена ровно один раз').toMatchObject({
        state: 'executed',
        executionCount: 1,
        amountKopecks,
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

  test('после отказа создаёт исправленное задание, и оно выполняется', async ({
    page,
    emulator,
    apiAs,
  }) => {
    const rules = await emulator.rules();
    const doneTimeout = doneWithinMs(rules.executionDelaySeconds);
    test.setTimeout(answeredWithinMs() + doneTimeout + 30_000);

    const api = await apiAs(sokolova);
    const recipient = acceptedRecipient(await api.recipients(), rules);
    const purpose = uniquePurpose('исправленное');
    const correctedAmount = acceptedAmountKopecks(rules);
    // Отказ по правилу исполнителя «сумма выше лимита»: исправленное задание сумму уменьшит.
    const rejected = await api.createTask({
      recipientId: recipient.id,
      amountKopecks: overLimitAmountKopecks(rules),
      purpose,
    });

    await signIn(page, sokolova);
    await page.goto(`/initiator/tasks/${rejected.number}`);
    const heading = page.getByRole('heading', { level: 1 });

    await test.step('исполнитель отказал: «Отклонено», «Создать исправленное»', async () => {
      await expect(heading).toHaveText(cardHeading(rejected.number, 'Отклонено'), {
        timeout: answeredWithinMs(),
      });
      await page
        .getByRole('link', { name: `Создать исправленное вместо ${taskNumber(rejected.number)}` })
        .click();
    });

    await test.step('форма заполнена данными отклонённого, сумма исправлена', async () => {
      await expect(heading).toHaveText('Исправленное задание');
      // Над формой — какое задание заменит исправленное и почему его отклонили.
      const replaced = page
        .getByRole('note')
        .filter({ hasText: `задание ${taskNumber(rejected.number)}` });
      await expect(replaced).toContainText('Причина отказа: «Сумма выше лимита исполнителя');
      await expect(page.getByRole('combobox', { name: 'Получатель' })).toHaveValue(recipient.name);
      await expect(page.getByLabel('Назначение')).toHaveValue(purpose);

      await page.getByLabel('Сумма').fill(amountText(correctedAmount));
      await page.getByRole('button', { name: 'Создать задание' }).click();
    });

    await test.step('исправленное задание доходит до «Выполнено»', async () => {
      await expect(page).toHaveURL(/\/initiator\/tasks\/\d+$/);
      await expect(page).not.toHaveURL(new RegExp(`/${rejected.number}$`));
      await expect(heading).toHaveText(cardHeading('\\d+', 'Выполнено'), {
        timeout: doneTimeout,
      });

      // Исполнитель получил обе операции: отклонённую не исполнял, исправленную исполнил один раз.
      const operations = await emulator.operationsWithPurpose(purpose);
      expect(operations, 'отклонённая и исправленная операции').toHaveLength(2);
      expect(operations.find(({ state }) => state === 'rejected')).toMatchObject({
        executionCount: 0,
        amountKopecks: rejected.amountKopecks,
      });
      expect(operations.find(({ state }) => state === 'executed')).toMatchObject({
        executionCount: 1,
        amountKopecks: correctedAmount,
      });
    });
  });

  test('не видит чужое задание ни в списке, ни по прямой ссылке', async ({
    page,
    emulator,
    apiAs,
    pageAs,
  }) => {
    const rules = await emulator.rules();
    const api = await apiAs(lebedev);
    const foreign = await api.createTask({
      recipientId: acceptedRecipient(await api.recipients(), rules).id,
      amountKopecks: acceptedAmountKopecks(rules),
      purpose: uniquePurpose('чужое задание'),
    });
    const number = taskNumber(foreign.number);

    await test.step('владелец находит задание поиском по номеру', async () => {
      const owner = await pageAs(lebedev);
      await section(owner, 'Мои задания').click();
      await owner
        .getByRole('searchbox', { name: 'Номер или получатель' })
        .fill(String(foreign.number));
      await expect(
        owner.getByRole('table', { name: 'Мои задания' }).getByRole('link', { name: number }),
      ).toBeVisible();
    });

    await signIn(page, kovaleva);

    await test.step('другой инициатор тем же поиском не находит ничего', async () => {
      await section(page, 'Мои задания').click();
      await page
        .getByRole('searchbox', { name: 'Номер или получатель' })
        .fill(String(foreign.number));
      const table = page.getByRole('table', { name: 'Мои задания' });
      await expect(table.getByText('Ничего не найдено')).toBeVisible();
      await expect(table.getByRole('link', { name: number })).toHaveCount(0);
    });

    await test.step('по прямой ссылке — «Задание не найдено»', async () => {
      await page.goto(`/initiator/tasks/${foreign.number}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Задание не найдено');
      await expect(page.getByText(number)).toHaveCount(0);
    });
  });

  test('видит выполненное задание в отчёте о выполнении за день исполнения', async ({
    page,
    emulator,
    apiAs,
  }) => {
    const rules = await emulator.rules();
    const doneTimeout = doneWithinMs(rules.executionDelaySeconds);
    test.setTimeout(doneTimeout + 60_000);

    const api = await apiAs(kovaleva);
    const amountKopecks = acceptedAmountKopecks(rules);
    const created = await api.createTask({
      recipientId: acceptedRecipient(await api.recipients(), rules).id,
      amountKopecks,
      purpose: uniquePurpose('отчёт'),
    });
    const number = taskNumber(created.number);

    const result = await test.step('задание выполнено', async () => {
      await expect
        .poll(async () => (await api.initiatorTask(created.number)).status, {
          timeout: doneTimeout,
        })
        .toBe('done');
      const { result } = await api.initiatorTask(created.number);
      if (result === null) throw new Error(`У выполненного задания ${number} нет результата`);
      return result;
    });

    await signIn(page, kovaleva);

    await test.step('отчёт за день исполнения: строка задания с документом', async () => {
      // День исполнения — в поясе браузера, как его считает страница отчёта.
      const day = await page.evaluate((iso) => {
        const date = new Date(iso);
        const pad = (value: number) => String(value).padStart(2, '0');
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
      }, result.executedAt);
      // Период и размер страницы — в адресе отчёта, как в ссылке, которой делятся.
      await page.goto(`/initiator/report?from=${day}&to=${day}&size=100`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Отчёт о выполнении');

      const row = await findReportRow(page, number);
      await expect(row).toContainText(result.paymentDocument);
    });

    await test.step('CSV отчёта содержит ту же строку', async () => {
      const downloading = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Скачать CSV' }).click();
      const text = await readFile(await (await downloading).path(), 'utf8');
      expect(text.startsWith('\uFEFF'), 'UTF-8 с BOM для Excel').toBe(true);
      const line = text.split('\r\n').find((cells) => cells.startsWith(`${created.number};`));
      expect(line, `строка задания ${number} в CSV`).toBeDefined();
      expect(line).toContain(result.paymentDocument);
      expect(line).toContain(amountText(amountKopecks));
    });
  });
});

/**
 * Строка задания в отчёте. Отчёт идёт по времени исполнения, поэтому задание сценария — среди
 * последних, но соседние сценарии могут выполнить свои позже: страницы просматриваются по порядку.
 */
async function findReportRow(page: Page, number: string) {
  const table = page.getByRole('table', { name: 'Отчёт о выполнении' });
  const row = table.getByRole('row').filter({ has: page.getByRole('link', { name: number }) });
  const pages = page.getByText(/^Страница \d+ из \d+$/);
  const next = page.getByRole('button', { name: 'Следующая страница' });

  await expect(pages).toHaveText(/^Страница 1 из \d+$/);
  for (let current = 1; ; current += 1) {
    // Таблица — срез ответа, который уже загружен: строка страницы видна сразу.
    if ((await row.count()) > 0) return row;
    await expect(next, `задания ${number} нет ни на одной странице отчёта`).toBeEnabled();
    await next.click();
    await expect(pages).toHaveText(new RegExp(`^Страница ${current + 1} из \\d+$`));
  }
}
