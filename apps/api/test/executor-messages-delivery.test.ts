import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { UNTIL } from './support/wait.js';

/** Сообщение исполнителя на пульте эмулятора: сколько раз отправлено и когда доставлено. */
interface EmulatorMessage {
  messageNumber: number;
  kind: string;
  sendCount: number;
  deliveredAt: string | null;
}

/**
 * Уровень 3 (ADR-0022): приложение, два фоновых процесса и настоящий эмулятор. Первый запрос
 * состояния отодвинут на 10 минут: задание может дойти до «Выполнено» только входящим сообщением.
 */
describe('Входящие сообщения исполнителя на стенде с эмулятором', () => {
  let stand: ExchangeStand;

  beforeAll(async () => {
    stand = await startExchangeStand({ env: { FIRST_STATUS_QUERY_AFTER_SECONDS: '600' } });
  });

  afterAll(async () => {
    await stand?.close();
  });

  it('при далёком первом запросе состояния задание доходит до «Выполнено» входящим сообщением', async () => {
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);

    const done = await vi.waitFor(async () => {
      const card = await stand.card(created.number);
      expect(card.status).toBe('done');
      return card;
    }, UNTIL);

    const operation = await stand.emulatorOperation(key);
    expect(operation).toMatchObject({ state: 'executed', executionCount: 1 });
    // Сообщения одной операции эмулятор шлёт без порядка (ADR-0006): если результат применён
    // раньше любой квитанции, квитанция устарела и строки о ней в хронологии нет.
    const receiptApplied = await stand.db
      .selectFrom('executor_info')
      .select('id')
      .where('task_number', '=', created.number)
      .where('kind', '=', 'receipt')
      .where('verdict', '=', 'applied')
      .execute();
    expect(done.timeline.map((entry) => entry.text[0])).toEqual([
      'Задание создано',
      ...(receiptApplied.length > 0 ? ['Исполнитель принял задание'] : []),
      `Выплата произведена: платёжный документ ${done.result?.paymentDocument}, исполнено в `,
    ]);

    // Запроса состояния не было: результат применён из сообщения исполнителя.
    const queries = await stand.db
      .selectFrom('status_queries')
      .select('id')
      .where('task_number', '=', created.number)
      .execute();
    expect(queries).toEqual([]);
    const applied = await stand.db
      .selectFrom('executor_info')
      .select(['source', 'kind', 'seq'])
      .where('task_number', '=', created.number)
      .where('verdict', '=', 'applied')
      .orderBy('id')
      .execute();
    expect(applied.at(-1)).toEqual({ source: 'message', kind: 'result', seq: 2 });

    // Квитанция и результат доставлены с первой отправки: приложение ответило 2xx. Отметку
    // о доставке эмулятор ставит после ответа, поэтому её ждём.
    await vi.waitFor(async () => {
      const response = await fetch(`${stand.executorUrl}/console/api/operations/${key}`);
      const { messages } = (await response.json()) as { messages: EmulatorMessage[] };
      expect(
        messages.map(({ messageNumber, kind, sendCount, deliveredAt }) => ({
          messageNumber,
          kind,
          sendCount,
          delivered: deliveredAt !== null,
        })),
      ).toEqual([
        { messageNumber: 1, kind: 'receipt', sendCount: 1, delivered: true },
        { messageNumber: 2, kind: 'result', sendCount: 1, delivered: true },
      ]);
    }, UNTIL);
  });
});
