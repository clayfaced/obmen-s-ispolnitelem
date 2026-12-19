import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';

/**
 * Уровень 3 (ADR-0022): приложение, два фоновых процесса отдельными процессами ОС и настоящий
 * эмулятор. Итог обмена проверяется по счётчику исполнений эмулятора.
 */
describe('Доставка задания исполнителю фоновыми процессами', () => {
  let stand: ExchangeStand;

  beforeAll(async () => {
    stand = await startExchangeStand();
  });

  afterAll(async () => {
    await stand?.close();
  });

  it('созданное задание само доходит до «Выполнено», эмулятор исполнил операцию один раз', async () => {
    const created = await stand.createTask();
    expect(created.status).toBe('sending');

    const done = await vi.waitFor(
      async () => {
        const card = await stand.card(created.number);
        expect(card.status).toBe('done');
        return card;
      },
      { timeout: 20_000, interval: 250 },
    );

    const operation = await stand.emulatorOperation(await stand.operationKey(created.number));
    expect(operation).toMatchObject({ state: 'executed', executionCount: 1 });

    expect(done.result?.paymentDocument).toEqual(expect.any(String) as unknown);
    expect(done.text[0]).toBe(
      `Выплата произведена: платёжный документ ${done.result?.paymentDocument}, исполнено в `,
    );
    expect(done.timeline.map((entry) => entry.text)).toEqual([
      'Задание создано',
      'Исполнитель принял задание',
      `Выплата произведена, платёжный документ ${done.result?.paymentDocument}`,
    ]);
  });
});
