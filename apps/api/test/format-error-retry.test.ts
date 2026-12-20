import { operatorQueueSchema, operatorTaskCardSchema } from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { emulatorConsole } from './support/emulator-console.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { UNTIL } from './support/wait.js';

/**
 * Уровень 3 (ADR-0022): ручной повтор после ошибки формата на приложении, двух фоновых процессах
 * и настоящем эмуляторе. Ошибку формата включает пульт эмулятора; итог проверяется и по счётчику
 * исполнений эмулятора.
 */
describe('Ошибка формата и «Повторить сейчас»', () => {
  let stand: ExchangeStand;

  beforeAll(async () => {
    // Фоновые процессы запускаются, когда сбой уже включён для ключа операции: иначе первая
    // попытка ушла бы раньше сбоя.
    stand = await startExchangeStand({ workers: 0 });
  });

  afterEach(async () => {
    await emulatorConsole(stand.executorUrl).disableFaults();
  });

  afterAll(async () => {
    await stand?.close();
  });

  it('ошибка формата останавливает автоповторы; «Повторить сейчас» уходит с новым идентификатором и тем же ключом, задание «Выполнено», операция исполнена один раз', async () => {
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);
    // Ошибка формата на одну попытку: следующая, ручная, проходит.
    await emulatorConsole(stand.executorUrl).enableFault({
      kind: 'format_error',
      operationKey: key,
      count: 1,
    });
    await Promise.all([stand.startWorker(), stand.startWorker()]);

    const stopped = await vi.waitFor(async () => {
      const card = await stand.operatorCard(created.number);
      expect(card.techState).toBe('stopped_format_error');
      return card;
    }, UNTIL);
    expect(stopped.nextAction).toBeNull();
    expect(stopped.journal.filter((entry) => entry.type === 'attempt')).toMatchObject([
      {
        attemptNumber: 1,
        trigger: 'system',
        outcome: 'format_error',
        failureDetail: 'Запрос не разобран: на пульте эмулятора включена ошибка формата',
      },
    ]);
    expect((await stand.card(created.number)).text).toEqual(['Задержка, оператор разбирается.']);
    const queue = operatorQueueSchema.parse(
      (await http(stand.api.app).get('/api/operator/queue').set('Cookie', stand.operator)).body,
    );
    const formatError = queue.groups.find((group) => group.reason === 'format_error');
    expect(formatError?.items.find((item) => item.task?.number === created.number)).toMatchObject({
      task: { version: stopped.version },
      quickAction: { action: 'retry_now', available: true },
    });

    const response = await http(stand.api.app)
      .post(`/api/operator/tasks/${created.number}/retry-now`)
      .set('Cookie', stand.operator)
      .send({ version: stopped.version });

    expect(response.status).toBe(200);
    expect(operatorTaskCardSchema.parse(response.body).techState).toBe('awaiting_attempt');
    await vi.waitFor(
      async () => expect((await stand.card(created.number)).status).toBe('done'),
      UNTIL,
    );
    const operation = await stand.emulatorOperation(key);
    expect(operation).toMatchObject({ state: 'executed', executionCount: 1 });
    // Итог мог прийти сообщением, пока ответ на попытку ещё в пути: журнал — когда у попытки есть исход.
    const attempts = await vi.waitFor(async () => {
      const { journal } = await stand.operatorCard(created.number);
      const found = journal.flatMap((entry) => (entry.type === 'attempt' ? [entry] : []));
      expect(found.map((entry) => entry.outcome)).not.toContain('sending');
      return found;
    }, UNTIL);
    expect(attempts.map(({ attemptNumber, trigger }) => [attemptNumber, trigger])).toEqual([
      [1, 'system'],
      [2, 'retry_now'],
    ]);
    // Обе попытки — по одному ключу операции, у каждой свой идентификатор.
    expect(operation?.attempts.map((attempt) => [attempt.attemptId, attempt.outcome])).toEqual([
      [attempts[0]?.id, 'format_error'],
      [attempts[1]?.id, 'registered'],
    ]);
    expect(attempts[0]?.id).not.toBe(attempts[1]?.id);
  });
});
