import { recipientListSchema } from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { UNTIL } from './support/wait.js';

/** Получатель, которого исполнитель-эмулятор на этом стенде блокирует. */
const BLOCKED_CODE = 'RCP-007';

/**
 * Уровень 3 (ADR-0022): отказ исполнителя и исправленное задание (ADR-0011) на приложении,
 * двух фоновых процессах и настоящем эмуляторе. Итог проверяется и по счётчику исполнений:
 * «Повторить сейчас» оператора отклонённое не отправляет.
 */
describe('Отказ исполнителя и исправленное задание', () => {
  let stand: ExchangeStand;

  beforeAll(async () => {
    stand = await startExchangeStand({ emulatorEnv: { BLOCKED_RECIPIENTS: BLOCKED_CODE } });
  });

  afterAll(async () => {
    await stand?.close();
  });

  it('заблокированный получатель — «Отклонено» без исполнения; исправленное задание другому получателю — «Выполнено», отклонённое больше не требует действия', async () => {
    const list = await http(stand.api.app).get('/api/recipients').set('Cookie', stand.initiator);
    const recipients = recipientListSchema.parse(list.body).items;
    const blocked = recipients.find((recipient) => recipient.code === BLOCKED_CODE);
    const allowed = recipients.find((recipient) => recipient.code !== BLOCKED_CODE);
    if (blocked === undefined || allowed === undefined) throw new Error('Нет получателей');
    const content = { amountKopecks: 4_200_00, purpose: 'Оплата по договору № 21' };

    const original = await stand.createTask({ recipientId: blocked.id, ...content });

    const rejected = await vi.waitFor(async () => {
      const card = await stand.card(original.number);
      expect(card.status).toBe('rejected');
      return card;
    }, UNTIL);
    expect(rejected).toMatchObject({
      actionRequired: true,
      actionLine: 'Ваше действие: требуется',
      text: [
        'Исполнитель отказал: Получатель заблокирован исполнителем. Создайте исправленное задание.',
      ],
      rejection: { code: 'recipient_blocked', text: 'Получатель заблокирован исполнителем' },
    });
    expect(await stand.emulatorOperation(await stand.operationKey(original.number))).toMatchObject({
      state: 'rejected',
      executionCount: 0,
    });

    // Повторно отправить отклонённое оператор не может: исправляет только инициатор.
    const { version } = await stand.operatorCard(original.number);
    const retry = await http(stand.api.app)
      .post(`/api/operator/tasks/${original.number}/retry-now`)
      .set('Cookie', stand.operator)
      .send({ version });
    expect(retry.status).toBe(422);
    expect(retry.body).toEqual({
      code: 'action_unavailable',
      message:
        'Отклонённое задание повторно не отправляется: исправить его может только инициатор, создав исправленное задание.',
    });

    const corrected = await stand.createTask({
      recipientId: allowed.id,
      ...content,
      replacesNumber: original.number,
    });

    expect(corrected.replacesNumber).toBe(original.number);
    const done = await vi.waitFor(async () => {
      const card = await stand.card(corrected.number);
      expect(card.status).toBe('done');
      return card;
    }, UNTIL);
    expect(done.recipient.id).toBe(allowed.id);
    expect(await stand.emulatorOperation(await stand.operationKey(corrected.number))).toMatchObject(
      { state: 'executed', executionCount: 1 },
    );
    // Отклонённое так и не исполнено: исправленное задание — другая операция.
    expect(await stand.emulatorOperation(await stand.operationKey(original.number))).toMatchObject({
      state: 'rejected',
      executionCount: 0,
    });
    expect(await stand.card(original.number)).toMatchObject({
      status: 'rejected',
      actionRequired: false,
      replacedByNumber: corrected.number,
    });
  });
});
