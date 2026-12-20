import type { OperatorTaskCard } from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { type EmulatorConsole, emulatorConsole } from './support/emulator-console.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { type MessageRelay, startMessageRelay } from './support/message-relay.js';
import { UNTIL } from './support/wait.js';

/** Аренда убиваемого процесса, с: замена подхватит брошенную попытку через секунды. */
const DOOMED_LEASE_SECONDS = 8;

/**
 * Уровень 3 (ADR-0020, ADR-0022): фоновый процесс останавливается посреди доставки, пока
 * исполнитель держит попытку (сбой «задержка попытки» на пульте). Фоновые процессы — отдельные
 * процессы ОС, исполнитель — настоящий эмулятор, итог — по его счётчику исполнений.
 *
 * Сообщения исполнителя до приложения не доходят: исход задание узнаёт только из ответов
 * на попытку и запрос состояния, поэтому брошенную попытку повторяет именно фоновый процесс.
 */
describe('Фоновый процесс остановлен посреди доставки', () => {
  let relay: MessageRelay;
  let stand: ExchangeStand;
  let emulator: EmulatorConsole;

  beforeAll(async () => {
    // Посредник без адреса пересылки отвечает на каждое сообщение `503`.
    relay = await startMessageRelay();
    stand = await startExchangeStand({
      workers: 0,
      emulatorEnv: { APP_MESSAGES_URL: relay.url },
    });
    emulator = emulatorConsole(stand.executorUrl);
  });

  afterEach(async () => {
    for (const worker of stand.workers) worker.kill('SIGKILL');
    await Promise.all(stand.workers.map((worker) => worker.exited));
    await emulator.disableFaults();
  });

  afterAll(async () => {
    await stand?.close();
    await relay?.close();
  });

  /**
   * Новое задание, попытку по которому исполнитель задержит на `delaySeconds`. Фоновый процесс
   * проверка запускает сама после этого: иначе попытка ушла бы раньше сбоя.
   */
  async function newHeldTask(delaySeconds: number) {
    const card = await stand.createTask();
    const key = await stand.operationKey(card.number);
    const fault = await emulator.enableFault({
      kind: 'attempt_delay',
      operationKey: key,
      count: 1,
      delaySeconds,
    });
    return { number: card.number, key, fault };
  }

  /** Сбой сработал — попытка дошла до исполнителя и задержана: обмен в пути. */
  async function attemptHeld(fault: number) {
    await vi.waitFor(
      async () => expect((await emulator.faults()).map((active) => active.id)).not.toContain(fault),
      { ...UNTIL, interval: 20 },
    );
  }

  /** Операция на пульте, когда исполнитель её исполнил. */
  async function executedOperation(key: string) {
    return vi.waitFor(async () => {
      const operation = await stand.emulatorOperation(key);
      expect(operation?.state).toBe('executed');
      return operation!;
    }, UNTIL);
  }

  it('процесс убит (SIGKILL), пока исполнитель держит попытку: после аренды другой процесс повторяет её с новым идентификатором и тем же ключом, брошенная получает «исход неизвестен», операция исполнена один раз', async () => {
    const task = await newHeldTask(DOOMED_LEASE_SECONDS - 2);
    const doomed = await stand.startWorker({ LEASE_SECONDS: String(DOOMED_LEASE_SECONDS) });
    await attemptHeld(task.fault);
    doomed.kill('SIGKILL');
    await doomed.exited;
    await stand.startWorker();

    const card = await vi.waitFor(async () => {
      const current = await stand.operatorCard(task.number);
      expect(
        attemptsOf(current).map(({ attemptNumber, trigger, outcome }) => [
          attemptNumber,
          trigger,
          outcome,
        ]),
      ).toEqual([
        [1, 'system', 'unknown'],
        [2, 'system', 'receipt'],
      ]);
      return current;
    }, UNTIL);
    const [abandoned, repeated] = attemptsOf(card) as [Attempt, Attempt];
    expect(abandoned.failureDetail).toBe(
      'Аренда истекла, а исход не записан: фоновый процесс не завершил обмен',
    );
    expect(repeated.id).not.toBe(abandoned.id);
    expect(Date.parse(repeated.at)).toBeGreaterThanOrEqual(
      Date.parse(abandoned.at) + DOOMED_LEASE_SECONDS * 1_000,
    );

    // Задержанная попытка дошла до исполнителя и после задержки: обе попытки — одна операция,
    // исполненная один раз. Какая из них зарегистрировала операцию, зависит от того, как быстро
    // запустилась замена.
    const operation = await vi.waitFor(async () => {
      const current = await executedOperation(task.key);
      expect(current.attempts.map((attempt) => attempt.attemptId).toSorted()).toEqual(
        [abandoned.id, repeated.id].toSorted(),
      );
      return current;
    }, UNTIL);
    expect(operation.executionCount).toBe(1);
    expect(operation.attempts.find((attempt) => attempt.attemptId === abandoned.id)).toMatchObject({
      faults: ['attempt_delay'],
    });
    expect(operation.attempts.map((attempt) => attempt.outcome).toSorted()).toEqual([
      'known_state',
      'registered',
    ]);
  });

  // На Windows сигналы не доставляются процессу: kill() завершает его сразу. Проверка идёт
  // в Linux (команда прогона в контейнере — ADR-0022); остановку в процессе проверяет
  // delivery-in-flight.test.ts.
  it.skipIf(process.platform === 'win32')(
    'SIGTERM, пока исполнитель держит попытку: процесс дожидается ответа, записывает исход и завершается с кодом 0',
    async () => {
      const task = await newHeldTask(3);
      const worker = await stand.startWorker();
      await attemptHeld(task.fault);

      worker.kill('SIGTERM');
      const { exitCode, logs } = await worker.exited;

      expect(exitCode).toBe(0);
      expect(logs.map((record) => record.msg)).toEqual(
        expect.arrayContaining([
          'Новые задания не берутся, дожидаемся начатых обменов',
          'Попытка: квитанция',
          'Фоновый процесс остановлен',
        ]),
      );
      const card = await stand.operatorCard(task.number);
      expect(
        attemptsOf(card).map(({ attemptNumber, outcome }) => [attemptNumber, outcome]),
      ).toEqual([[1, 'receipt']]);
      expect(card.status).toBe('accepted');
      expect(await executedOperation(task.key)).toMatchObject({ executionCount: 1 });
    },
  );
});

type Attempt = ReturnType<typeof attemptsOf>[number];

/** Попытки задания из журнала обмена карточки оператора, старые первыми. */
function attemptsOf(card: OperatorTaskCard) {
  return card.journal.flatMap((entry) => (entry.type === 'attempt' ? [entry] : []));
}
