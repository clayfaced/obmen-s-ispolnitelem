import { queryStateResultSchema } from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { emulatorConsole } from './support/emulator-console.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { UNTIL } from './support/wait.js';

/**
 * Уровень 3 (ADR-0022): «Запросить состояние» на приложении, двух фоновых процессах и настоящем
 * эмуляторе. Сбои включает пульт эмулятора — для всех операций, пока проверка создаёт задание:
 * фоновые процессы уже идут, и первая попытка ушла бы раньше сбоя для ключа. Итог сверяется
 * и со счётчиком исполнений эмулятора.
 */
describe('«Запросить состояние» с настоящим исполнителем', () => {
  let stand: ExchangeStand;

  beforeAll(async () => {
    // Автоматический запрос состояния — нескоро: итог узнаёт оператор, а не Система.
    stand = await startExchangeStand({ env: { FIRST_STATUS_QUERY_AFTER_SECONDS: '600' } });
  });

  afterEach(async () => {
    await emulatorConsole(stand.executorUrl).disableFaults();
  });

  afterAll(async () => {
    await stand?.close();
  });

  function queryState(number: number, version: number) {
    return http(stand.api.app)
      .post(`/api/operator/tasks/${number}/query-state`)
      .set('Cookie', stand.operator)
      .send({ version });
  }

  it('результат потерян — сообщение не разобрано; оператор запрашивает состояние, задание «Выполнено», операция исполнена один раз', async () => {
    await emulatorConsole(stand.executorUrl).enableFault({ kind: 'garbled_message' });
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);

    // Исполнитель исполнил операцию, а оба его сообщения пришли испорченными и приняты с первой
    // отправки: больше они не уйдут. Отметку о доставке эмулятор ставит после ответа — её ждём.
    const operation = await vi.waitFor(async () => {
      const current = await stand.emulatorOperation(key);
      expect(current).toMatchObject({ state: 'executed', executionCount: 1 });
      expect(current?.messages.map((message) => message.deliveredAt !== null)).toEqual([
        true,
        true,
      ]);
      return current!;
    }, UNTIL);
    const lost = await stand.operatorCard(created.number);
    expect(lost).toMatchObject({ status: 'accepted', techState: 'awaiting_result' });

    const response = await queryState(created.number, lost.version);

    expect(response.status).toBe(200);
    const { card, query } = queryStateResultSchema.parse(response.body);
    expect(query).toEqual({
      outcome: 'info_received',
      text: 'Сведения получены: результат — применено',
    });
    expect(card).toMatchObject({
      status: 'done',
      infoSource: 'status_query',
      result: { paymentDocument: operation.result?.paymentDocumentNumber },
      version: lost.version + 1,
    });
    expect(
      card.journal.flatMap((entry) =>
        entry.type === 'status_query' ? [[entry.initiatedBy, entry.outcome]] : [],
      ),
    ).toEqual([['operator', 'info_received']]);
    expect((await stand.card(created.number)).status).toBe('done');
    expect(await stand.emulatorOperation(key)).toMatchObject({ executionCount: 1 });
  });

  it('«такой операции нет» по незакрытому заданию статус не меняет: ошибка формата, исполнитель операцию не регистрировал', async () => {
    await emulatorConsole(stand.executorUrl).enableFault({ kind: 'format_error' });
    const created = await stand.createTask();
    const stopped = await vi.waitFor(async () => {
      const card = await stand.operatorCard(created.number);
      expect(card.techState).toBe('stopped_format_error');
      return card;
    }, UNTIL);
    await emulatorConsole(stand.executorUrl).disableFaults();

    const response = await queryState(created.number, stopped.version);

    expect(response.status).toBe(200);
    const { card, query } = queryStateResultSchema.parse(response.body);
    expect(query).toEqual({ outcome: 'not_found', text: 'Такой операции у исполнителя нет' });
    expect(card).toMatchObject({
      status: 'sending',
      techState: 'stopped_format_error',
      version: stopped.version,
      nextAction: null,
    });
    expect((await stand.card(created.number)).status).toBe('sending');
    expect(await stand.emulatorOperation(stopped.operationKey)).toBeNull();
  });
});
