import {
  type OperatorTaskCard,
  operatorQueueSchema,
  queueRecordResolutionSchema,
} from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { emulatorConsole } from './support/emulator-console.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { type MessageRelay, startMessageRelay } from './support/message-relay.js';
import { UNTIL } from './support/wait.js';

/**
 * Уровень 3 (ADR-0022), сценарий «Противоречивые сведения» (ADR-0006, ADR-0016): приложение,
 * два фоновых процесса и настоящий эмулятор. Сбой «противоречивый итог» включает пульт:
 * после результата исполнитель шлёт сообщение с отказом. Задание сохраняет первый итог и
 * попадает в очередь; запись снимает только оператор — «Отметить разобранным» с комментарием.
 */
describe('Противоречивые сведения', () => {
  let relay: MessageRelay;
  let stand: ExchangeStand;

  beforeAll(async () => {
    relay = await startMessageRelay();
    // Фоновые процессы запускаются, когда сбой для ключа операции уже включён.
    stand = await startExchangeStand({
      workers: 0,
      // Задержанное сообщение эмулятор отправляет снова раз в секунду.
      emulatorEnv: { APP_MESSAGES_URL: relay.url, MESSAGE_RETRY_PAUSE_MAX_SECONDS: '1' },
    });
    relay.forwardTo(stand.messagesUrl);
  });

  afterAll(async () => {
    await stand?.close();
    await relay?.close();
  });

  /** Очередь оператора: номера заданий в группе «Противоречивые сведения». */
  async function contradictions() {
    const response = await http(stand.api.app)
      .get('/api/operator/queue')
      .set('Cookie', stand.operator);
    const group = operatorQueueSchema
      .parse(response.body)
      .groups.find((candidate) => candidate.reason === 'contradiction');
    return group?.items.map((item) => item.task?.number) ?? [];
  }

  it('после результата исполнитель сообщил отказ: задание остаётся «Выполнено» с первым итогом, запись «Противоречивые сведения» в очереди, разбор с комментарием снимает её, операция исполнена один раз', async () => {
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);
    await emulatorConsole(stand.executorUrl).enableFault({
      kind: 'contradictory_outcome',
      operationKey: key,
      count: 1,
    });
    // Порядок прихода сообщений одной операции не обещан (ADR-0006): эмулятор шлёт результат
    // и отказ одним шагом. Сообщения задержаны в пути, пока задание не узнает результат
    // запросом состояния: тогда первый итог — результат.
    relay.hold(key);
    await Promise.all([stand.startWorker(), stand.startWorker()]);

    const done = await vi.waitFor(async () => {
      const card = await stand.card(created.number);
      expect(card.status).toBe('done');
      return card;
    }, UNTIL);
    relay.release(key);
    // Эмулятор доставил все три сообщения: отметку о доставке он ставит после ответа
    // приложения, а приложение отвечает после фиксации.
    const operation = await vi.waitFor(async () => {
      const current = (await stand.emulatorOperation(key))!;
      expect(
        current.messages.map(({ messageNumber, kind, deliveredAt, faults }) => ({
          messageNumber,
          kind,
          delivered: deliveredAt !== null,
          faults,
        })),
      ).toEqual([
        { messageNumber: 1, kind: 'receipt', delivered: true, faults: [] },
        { messageNumber: 2, kind: 'result', delivered: true, faults: [] },
        { messageNumber: 3, kind: 'rejection', delivered: true, faults: ['contradictory_outcome'] },
      ]);
      return current;
    }, UNTIL);

    // У всех попыток есть исход: ответ на попытку мог прийти позже результата.
    const card = await vi.waitFor(async () => {
      const current = await stand.operatorCard(created.number);
      expect(attemptOutcomes(current)).not.toContain('sending');
      return current;
    }, UNTIL);
    expect(card).toMatchObject({
      status: 'done',
      result: { paymentDocument: operation.result?.paymentDocumentNumber },
      queueRecords: [
        {
          kind: 'contradiction',
          summary:
            'Выплата могла не пройти · отказ: Выплата возвращена банком получателя: счёт закрыт',
        },
      ],
    });
    expect(
      card.journal.flatMap((entry) =>
        entry.type === 'info' && entry.seq === 3 ? [[entry.kind, entry.verdict]] : [],
      ),
    ).toEqual([['rejection', 'contradiction']]);
    // Инициатор видит прежний итог и прежнюю хронологию: противоречие — дело оператора.
    const { status, result, text, timeline } = await stand.card(created.number);
    expect({ status, result, text, timeline }).toEqual({
      status: done.status,
      result: done.result,
      text: done.text,
      timeline: done.timeline,
    });
    expect(await contradictions()).toContain(created.number);

    const response = await http(stand.api.app)
      .post(`/api/operator/queue-records/${card.queueRecords[0]!.id}/resolve`)
      .set('Cookie', stand.operator)
      .send({
        version: card.version,
        comment: 'Исполнитель подтвердил: отказ прислан по ошибке, выплата прошла',
      });

    expect(response.status).toBe(200);
    expect(queueRecordResolutionSchema.parse(response.body).card).toMatchObject({
      status: 'done',
      result: card.result,
      queueRecords: [],
    });
    expect(await contradictions()).not.toContain(created.number);
    expect(await stand.emulatorOperation(key)).toMatchObject({
      state: 'executed',
      executionCount: 1,
    });
  });
});

function attemptOutcomes(card: OperatorTaskCard) {
  return card.journal.flatMap((entry) => (entry.type === 'attempt' ? [entry.outcome] : []));
}
