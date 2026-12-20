import type { Page } from '@playwright/test';
import { belova, kovaleva, lebedev, mironov } from '../support/accounts.js';
import type { AppApi } from '../support/app-api.js';
import type { EmulatorConsole, ExecutorRules, FaultKind } from '../support/emulator-console.js';
import { expect, test } from '../support/fixtures.js';
import { acceptedAmountKopecks, acceptedRecipient, uniquePurpose } from '../support/payouts.js';
import { answeredWithinMs, doneWithinMs, noResultWithinMs } from '../support/stand.js';
import { section, signIn, taskNumber } from '../support/ui.js';

/**
 * Задержка результата на час: исполнитель принял задание, но не исполняет его, пока идёт
 * сценарий. Срабатывает один раз и удаляется сам; если сценарий упал раньше, его выключит
 * фикстура.
 */
const NO_RESULT_FOR_AN_HOUR = { kind: 'result_delay', count: 1, delaySeconds: 3_600 } as const;

test.describe('оператор', () => {
  test('закрывает задание из очереди «Нет результата» с причиной, инициатор видит «Закрыто без подтверждения»', async ({
    page,
    emulator,
    apiAs,
    pageAs,
  }) => {
    test.setTimeout(noResultWithinMs() + 60_000);
    const rules = await emulator.rules();
    const reason = `Выплату подтвердил банк получателя по телефону (${new Date().toISOString()})`;

    const task = await taskWithFault(await apiAs(lebedev), await apiAs(mironov), emulator, rules, {
      ...NO_RESULT_FOR_AN_HOUR,
      scenario: 'закрытие из очереди',
    });
    const number = taskNumber(task.number);

    await signIn(page, mironov);

    await test.step('задание попадает в очередь с причиной «Нет результата»', async () => {
      // Порог причины отсчитывается от квитанции: очередь обновляется сама.
      await openFromQueue(page, 'Нет результата', task.number, noResultWithinMs());
    });

    await test.step('«Считать выполненным» с причиной', async () => {
      await considerDone(page, task.number, reason);
      await expect(page.getByRole('status').filter({ hasText: 'Задание закрыто' })).toHaveText(
        'Задание закрыто без подтверждения',
      );
    });

    await test.step('инициатор видит «Закрыто без подтверждения», причину и кто закрыл', async () => {
      const initiator = await pageAs(lebedev);
      await initiator.goto(`/initiator/tasks/${task.number}`);
      const status = `${number} · Закрыто без подтверждения`;
      await expect(initiator.getByRole('heading', { level: 1 })).toHaveText(status);
      // Блок статуса подписан своим заголовком: в нём причина закрытия и кто закрыл.
      const statusBlock = initiator.getByRole('region', { name: status });
      await expect(statusBlock).toContainText(reason);
      await expect(statusBlock).toContainText(mironov.name);
    });
  });

  test('отмечает разобранной запись «Противоречивые сведения» с комментарием', async ({
    page,
    emulator,
    apiAs,
  }) => {
    const rules = await emulator.rules();
    const recordTimeout = doneWithinMs(rules.executionDelaySeconds);
    test.setTimeout(recordTimeout + 60_000);
    const comment = `Уточнили у исполнителя: выплата прошла (${new Date().toISOString()})`;

    // Противоречивый итог: исполнитель шлёт результат и отказ одновременно. Какой придёт первым,
    // не обещано (ADR-0006): задание станет «Выполнено» или «Отклонено», но запись очереди
    // «Противоречивые сведения» появится в обоих случаях. Сценарий ждёт запись, а не статус.
    const task = await taskWithFault(await apiAs(kovaleva), await apiAs(mironov), emulator, rules, {
      kind: 'contradictory_outcome',
      count: 1,
      scenario: 'противоречивый итог',
    });

    await signIn(page, mironov);

    await test.step('задание в очереди с причиной «Противоречивые сведения»', async () => {
      await openFromQueue(page, 'Противоречивые сведения', task.number, recordTimeout);
    });

    await test.step('«Отметить разобранным» с комментарием', async () => {
      const attention = page.getByRole('region', { name: 'Требует разбора' });
      await expect(attention).toContainText('Противоречивые сведения');
      await attention.getByRole('button', { name: 'Отметить разобранным…' }).click();
      await attention.getByRole('textbox', { name: 'Комментарий к разбору' }).fill(comment);
      await attention.getByRole('button', { name: 'Отметить разобранным', exact: true }).click();

      await expect(page.getByRole('status').filter({ hasText: 'Отмечено разобранным' })).toHaveText(
        'Отмечено разобранным: Противоречивые сведения',
      );
      await expect(attention).toBeHidden();
    });

    await test.step('комментарий — в журнале обмена, в очереди записи больше нет', async () => {
      await expect(
        page.getByRole('list', { name: 'Журнал обмена' }).getByRole('listitem').filter({
          hasText: comment,
        }),
      ).toBeVisible();

      // «В очередь» возвращает тот же вид: причина и поиск по номеру задания.
      await page.getByRole('link', { name: 'В очередь' }).click();
      await expect(reasonLink(page, 'Противоречивые сведения')).toHaveAttribute(
        'aria-current',
        'true',
      );
      await expect(page.getByRole('searchbox', { name: 'Номер или получатель' })).toHaveValue(
        String(task.number),
      );
      await expect(page.getByText('Ничего не найдено')).toBeVisible();
    });
  });

  test('второй оператор на том же задании видит «Задание изменилось»', async ({
    page,
    emulator,
    apiAs,
    pageAs,
  }) => {
    const rules = await emulator.rules();
    test.setTimeout(answeredWithinMs() + 60_000);

    const operatorApi = await apiAs(mironov);
    const task = await taskWithFault(await apiAs(lebedev), operatorApi, emulator, rules, {
      ...NO_RESULT_FOR_AN_HOUR,
      scenario: 'два оператора',
    });
    // Квитанция меняет версию карточки. Дальше, пока нет результата, версия стоит: обе
    // карточки открываются уже после квитанции и видят одно и то же.
    await expect
      .poll(async () => (await operatorApi.operatorTask(task.number)).status, {
        timeout: answeredWithinMs(),
      })
      .toBe('accepted');

    await signIn(page, mironov);
    await page.goto(`/operator/tasks/${task.number}`);
    const second = await pageAs(belova);
    await second.goto(`/operator/tasks/${task.number}`);

    // «Возобновить доставку» доступно только у закрытого задания.
    const resume = second.getByRole('button', { name: 'Возобновить доставку', exact: true });

    await test.step('второй оператор открыл «Считать выполненным» и пишет причину', async () => {
      await expect(resume).toBeDisabled();
      await second.getByRole('button', { name: 'Считать выполненным…' }).click();
      await dialogOf(second, task.number)
        .getByRole('textbox', { name: 'Причина' })
        .fill('Закрываю по звонку инициатора');
    });

    await test.step('первый оператор успевает закрыть задание раньше', async () => {
      await considerDone(page, task.number, 'Исполнитель подтвердил выплату письмом');
      await expect(page.getByRole('status').filter({ hasText: 'Задание закрыто' })).toHaveText(
        'Задание закрыто без подтверждения',
      );
    });

    await test.step('второй отправляет — «Задание изменилось», что изменилось и кто', async () => {
      const dialog = dialogOf(second, task.number);
      await dialog.getByRole('button', { name: 'Считать выполненным', exact: true }).click();
      await expect(dialog).toBeHidden();

      const changed = second.getByRole('alert').filter({ hasText: 'Задание изменилось' });
      await expect(changed).toContainText('Задание изменилось, действие не выполнено');
      await expect(changed.getByRole('list', { name: 'Что изменилось' })).toContainText(
        mironov.name,
      );
      // Карточка второго оператора уже свежая: задание закрыто, его можно только возобновить.
      await expect(resume).toBeEnabled();
    });
  });
});

/**
 * Задание инициатора и сбой эмулятора для его операции. Ключ операции знает карточка
 * оператора; сбой включается сразу после создания — раньше, чем исполнитель исполнит операцию
 * (задержка исполнения на пульте — 10 с в демо-профиле).
 */
async function taskWithFault(
  initiator: AppApi,
  operator: AppApi,
  emulator: EmulatorConsole,
  rules: ExecutorRules,
  fault: { kind: FaultKind; count?: number; delaySeconds?: number; scenario: string },
) {
  const { scenario, ...faultOptions } = fault;
  return test.step(`задание со сбоем «${fault.kind}» на пульте`, async () => {
    const task = await initiator.createTask({
      recipientId: acceptedRecipient(await initiator.recipients(), rules).id,
      amountKopecks: acceptedAmountKopecks(rules),
      purpose: uniquePurpose(scenario),
    });
    const { operationKey } = await operator.operatorTask(task.number);
    await emulator.enableFault({ ...faultOptions, operationKey });

    const operation = await emulator.operation(operationKey);
    expect(
      operation?.state,
      'исполнитель исполнил операцию раньше, чем включился сбой: стенд перегружен',
    ).not.toBe('executed');
    return task;
  });
}

/** Причина в колонке слева очереди; число заданий в ней входит в имя ссылки. */
function reasonLink(page: Page, reason: string) {
  return page
    .getByRole('navigation', { name: 'Причины очереди' })
    .getByRole('link', { name: new RegExp(`^${reason}`) });
}

/**
 * Очередь → причина → поиск по номеру → карточка задания. Строка ждётся до `timeout`: задание
 * попадает в причину не сразу, очередь обновляется сама.
 */
async function openFromQueue(page: Page, reason: string, number: number, timeout: number) {
  await section(page, 'Очередь').click();
  const rail = reasonLink(page, reason);
  await rail.click();
  // Поиск — после того как причина выбрана: иначе строка поиска уйдёт в адрес без причины.
  await expect(rail).toHaveAttribute('aria-current', 'true');
  await page.getByRole('searchbox', { name: 'Номер или получатель' }).fill(String(number));
  const link = page
    .getByRole('table', { name: `Очередь: ${reason}` })
    .getByRole('link', { name: taskNumber(number), exact: true });
  await expect(link).toBeVisible({ timeout });
  await link.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`Задание ${taskNumber(number)}`);
}

function dialogOf(page: Page, number: number) {
  return page.getByRole('dialog', { name: `Считать выполненным ${taskNumber(number)}?` });
}

/** «Считать выполненным…» в карточке оператора: диалог, причина, подтверждение. */
async function considerDone(page: Page, number: number, reason: string): Promise<void> {
  await page.getByRole('button', { name: 'Считать выполненным…' }).click();
  const dialog = dialogOf(page, number);
  await dialog.getByRole('textbox', { name: 'Причина' }).fill(reason);
  await dialog.getByRole('button', { name: 'Считать выполненным', exact: true }).click();
  await expect(dialog).toBeHidden();
}
