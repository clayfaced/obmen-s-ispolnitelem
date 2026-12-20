import {
  operatorCountersSchema,
  unparsedMessageListSchema,
  unparsedMessageSchema,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { emulatorConsole } from './support/emulator-console.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { UNTIL } from './support/wait.js';

/**
 * Уровень 3 (ADR-0022), сценарий 9 прототипа «Неразборчивый результат и запрос состояния»:
 * приложение, фоновый процесс и настоящий эмулятор; сбой «неразбираемое сообщение» включается
 * через API пульта. Приложение не может разобрать сообщения исполнителя, сохраняет их среди
 * неразобранных (ADR-0007) и узнаёт итог автоматическим запросом состояния.
 */
describe('Неразборчивый результат и запрос состояния', () => {
  let stand: ExchangeStand;

  beforeAll(async () => {
    // Фоновый процесс запускается после сбоя: иначе первая попытка уйдёт раньше него.
    stand = await startExchangeStand({ workers: 0 });
  });

  afterAll(async () => {
    await stand?.close();
  });

  async function unparsedOf(taskNumber: number) {
    const response = await http(stand.api.app)
      .get('/api/operator/unparsed-messages?state=all&size=100')
      .set('Cookie', stand.operator);
    return unparsedMessageListSchema
      .parse(response.body)
      .items.filter((item) => item.taskNumber === taskNumber);
  }

  async function unparsedCount() {
    const response = await http(stand.api.app)
      .get('/api/operator/counters')
      .set('Cookie', stand.operator);
    return operatorCountersSchema.parse(response.body).unparsedMessages;
  }

  it('сообщения исполнителя испорчены: они — среди неразобранных со ссылкой на задание, задание доходит до «Выполнено» автоматическим запросом состояния, разбор оператора снимает их со счётчика', async () => {
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);
    // Квитанция и результат уходят без порядка (ADR-0006): испорчены оба.
    await emulatorConsole(stand.executorUrl).enableFault({
      kind: 'garbled_message',
      operationKey: key,
      count: 2,
    });
    await stand.startWorker();

    const done = await vi.waitFor(async () => {
      const card = await stand.card(created.number);
      expect(card.status).toBe('done');
      return card;
    }, UNTIL);

    // Исполнитель исполнил операцию один раз, и оба его сообщения ушли испорченными и приняты
    // приложением с первой отправки. Отметку о доставке эмулятор ставит после ответа — её ждём.
    const operation = await vi.waitFor(async () => {
      const current = (await stand.emulatorOperation(key))!;
      expect(
        current.messages.map(({ messageNumber, sendCount, deliveredAt, faults }) => ({
          messageNumber,
          sendCount,
          delivered: deliveredAt !== null,
          faults,
        })),
      ).toEqual([
        { messageNumber: 1, sendCount: 1, delivered: true, faults: ['garbled_message'] },
        { messageNumber: 2, sendCount: 1, delivered: true, faults: ['garbled_message'] },
      ]);
      return current;
    }, UNTIL);
    expect(operation).toMatchObject({ state: 'executed', executionCount: 1 });
    expect(done.result?.paymentDocument).toBe(operation.result?.paymentDocumentNumber);

    // Итог применён из автоматического запроса состояния, а не из сообщения.
    const card = await stand.operatorCard(created.number);
    expect(card.infoSource).toBe('status_query');
    const appliedResult = card.journal.flatMap((entry) =>
      entry.type === 'info' && entry.kind === 'result' && entry.verdict === 'applied'
        ? [entry.source]
        : [],
    );
    expect(appliedResult).toEqual(['status_query']);
    expect(
      card.journal.some(
        (entry) =>
          entry.type === 'status_query' &&
          entry.initiatedBy === 'system' &&
          entry.outcome === 'info_received',
      ),
    ).toBe(true);

    // Оба сообщения — среди неразобранных: текст как пришёл, с ключом операции и заданием.
    const unparsed = await unparsedOf(created.number);
    expect(unparsed).toHaveLength(2);
    for (const message of unparsed) {
      expect(message).toMatchObject({
        source: 'message',
        parseResult: 'unparsed',
        operationKey: key,
        taskNumber: created.number,
        resolution: null,
      });
      expect(message.body).toContain(key);
      expect(() => JSON.parse(message.body) as unknown).toThrow();
    }

    // Оператор разбирает оба: счётчик уменьшается на два, у сообщений в карточке — разбор.
    const before = await unparsedCount();
    for (const message of unparsed) {
      const response = await http(stand.api.app)
        .post(`/api/operator/unparsed-messages/${message.id}/resolve`)
        .set('Cookie', stand.operator)
        .send({ comment: 'Результат получен запросом состояния, задание выполнено' });
      expect(response.status).toBe(200);
      expect(unparsedMessageSchema.parse(response.body).resolution?.comment).toBe(
        'Результат получен запросом состояния, задание выполнено',
      );
    }
    expect(await unparsedCount()).toBe(before - 2);
    const resolved = (await stand.operatorCard(created.number)).journal.flatMap((entry) =>
      entry.type === 'message' ? [entry.resolution?.by.name] : [],
    );
    expect(resolved).toEqual(['Олег Миронов', 'Олег Миронов']);
    // Разбор не меняет задание.
    expect((await stand.card(created.number)).status).toBe('done');
  });
});
