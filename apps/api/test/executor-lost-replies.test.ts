import type { OperatorTaskCard } from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  type EmulatorConsole,
  emulatorConsole,
  type EmulatorFault,
} from './support/emulator-console.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { type MessageRelay, startMessageRelay } from './support/message-relay.js';
import { UNTIL } from './support/wait.js';

/**
 * Пауза автоповтора, с. Длиннее шага исполнения эмулятора: к повторной попытке операция,
 * зарегистрированная первой, уже исполнена.
 */
const RETRY_PAUSE_SECONDS = 3;

/** Срок действия попытки, с: короткий, чтобы исполнитель мог задержать попытку дольше него. */
const ATTEMPT_TTL_SECONDS = 5;

/**
 * Уровень 3 (ADR-0022): ответ исполнителя потерян, опоздал или повторён. Настоящий эмулятор
 * со сбоями пульта, фоновый процесс — отдельный процесс ОС. Сообщения исполнителя идут через
 * посредника, который умеет задерживать их в пути. Итог — по счётчику исполнений эмулятора.
 */
describe('Ответ исполнителя потерян или опоздал', () => {
  let relay: MessageRelay;
  let stand: ExchangeStand;
  let emulator: EmulatorConsole;

  beforeAll(async () => {
    relay = await startMessageRelay();
    // Фоновый процесс запускает каждая проверка, когда сбои для ключа включены: иначе первая
    // попытка уходит раньше сбоя.
    stand = await startExchangeStand({
      workers: 0,
      env: {
        RETRY_PAUSE_MIN_SECONDS: String(RETRY_PAUSE_SECONDS),
        RETRY_PAUSE_MAX_SECONDS: String(RETRY_PAUSE_SECONDS),
        ATTEMPT_TTL_SECONDS: String(ATTEMPT_TTL_SECONDS),
      },
      // Задержанное сообщение эмулятор отправляет снова раз в секунду.
      emulatorEnv: { APP_MESSAGES_URL: relay.url, MESSAGE_RETRY_PAUSE_MAX_SECONDS: '1' },
    });
    relay.forwardTo(stand.messagesUrl);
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

  /** Новое задание; сбои пульта — для его ключа операции. */
  async function newTask(faults: Array<Omit<EmulatorFault, 'operationKey'>> = []) {
    const card = await stand.createTask();
    const key = await stand.operationKey(card.number);
    for (const fault of faults) await emulator.enableFault({ ...fault, operationKey: key });
    return { number: card.number, key };
  }

  async function waitForStatus(taskNumber: number, status: string) {
    return vi.waitFor(async () => {
      const card = await stand.card(taskNumber);
      expect(card.status).toBe(status);
      return card;
    }, UNTIL);
  }

  /**
   * Карточка оператора, когда у всех попыток есть исход: задание могло стать «Выполнено»
   * сообщением исполнителя, пока ответ на попытку ещё в пути.
   */
  async function settledCard(taskNumber: number) {
    return vi.waitFor(async () => {
      const card = await stand.operatorCard(taskNumber);
      expect(attemptsOf(card).filter((attempt) => attempt.outcome === 'sending')).toEqual([]);
      return card;
    }, UNTIL);
  }

  it('ответ потерян после исполнения: временный сбой, повтор с новым идентификатором попытки и тем же ключом получает квитанцию с результатом, операция исполнена один раз', async () => {
    const task = await newTask([{ kind: 'response_lost', count: 1 }]);
    // Сообщения исполнителя задержаны в пути: иначе результат пришёл бы сообщением раньше
    // паузы, и повторной попытки не было бы.
    relay.hold(task.key);
    await stand.startWorker();

    await waitForStatus(task.number, 'done');
    const card = await settledCard(task.number);
    const attempts = attemptsOf(card);
    expect(attempts.map(({ attemptNumber, outcome }) => [attemptNumber, outcome])).toEqual([
      [1, 'temporary_failure'],
      [2, 'receipt'],
    ]);
    const [lost, repeated] = attempts as [Attempt, Attempt];
    expect(lost.failureDetail).toMatch(/^Сетевая ошибка: /);
    expect(repeated.id).not.toBe(lost.id);
    expect(Date.parse(repeated.at) - Date.parse(lost.outcomeAt!)).toBeGreaterThanOrEqual(
      RETRY_PAUSE_SECONDS * 1_000,
    );
    // Квитанция с результатом: результат применён из ответа на повторную попытку.
    expect(infoOf(card)).toEqual([
      { source: 'attempt', attemptId: repeated.id, seq: 2, kind: 'result', verdict: 'applied' },
    ]);

    // Обе попытки пришли к исполнителю с одним ключом операции: вторая получила уже известное
    // состояние, операция исполнена один раз.
    const operation = await stand.emulatorOperation(task.key);
    expect(operation).toMatchObject({ state: 'executed', executionCount: 1 });
    expect(operation?.attempts).toMatchObject([
      { attemptId: lost.id, attemptNumber: 1, outcome: 'registered', faults: ['response_lost'] },
      { attemptId: repeated.id, attemptNumber: 2, outcome: 'known_state', faults: [] },
    ]);
  });

  it('ответ «попытка просрочена» — временный сбой: следующая попытка с новым сроком регистрирует операцию, исполнена один раз', async () => {
    // Исполнитель держит попытку дольше её срока действия и проверяет срок после задержки.
    const task = await newTask([
      { kind: 'attempt_delay', count: 1, delaySeconds: ATTEMPT_TTL_SECONDS + 1 },
    ]);
    await stand.startWorker();

    // Как при сбое связи: началась серия сбоев, следующая попытка — через паузу.
    const expired = await vi.waitFor(async () => {
      const card = await stand.operatorCard(task.number);
      expect(attemptsOf(card).map((attempt) => attempt.outcome)).toEqual(['attempt_expired']);
      return card;
    }, UNTIL);
    const [first] = attemptsOf(expired) as [Attempt];
    expect(first.failureDetail).toBe('Срок попытки истёк по часам исполнителя');
    expect(expired).toMatchObject({
      status: 'sending',
      techState: 'awaiting_attempt',
      failingSince: first.outcomeAt,
      nextAction: { kind: 'attempt', at: secondsAfter(first.outcomeAt!, RETRY_PAUSE_SECONDS) },
    });

    await waitForStatus(task.number, 'done');
    const attempts = attemptsOf(await settledCard(task.number));
    expect(attempts.map(({ attemptNumber, outcome }) => [attemptNumber, outcome])).toEqual([
      [1, 'attempt_expired'],
      [2, 'receipt'],
    ]);
    const [, next] = attempts as [Attempt, Attempt];
    expect(Date.parse(next.expiresAt)).toBeGreaterThan(Date.parse(first.expiresAt));

    const operation = await stand.emulatorOperation(task.key);
    expect(operation).toMatchObject({ state: 'executed', executionCount: 1 });
    expect(operation?.attempts).toMatchObject([
      {
        attemptId: first.id,
        attemptNumber: 1,
        outcome: 'attempt_expired',
        faults: ['attempt_delay'],
      },
      { attemptId: next.id, attemptNumber: 2, outcome: 'registered', faults: [] },
    ]);
  });

  it('сообщения, задержанные в пути, приходят после результата: повтор результата — «повтор», устаревшая квитанция статус не меняет', async () => {
    // Ответ на первую попытку потерян, сообщения задержаны: результат приходит ответом на
    // повторную попытку, а квитанции задание не получало. Результат исполнитель шлёт дважды.
    const task = await newTask([
      { kind: 'response_lost', count: 1 },
      { kind: 'duplicate_result', count: 1 },
    ]);
    relay.hold(task.key);
    await stand.startWorker();
    const done = await waitForStatus(task.number, 'done');
    const before = await settledCard(task.number);

    relay.release(task.key);
    // Эмулятор доставил все три сообщения, каждое — не с первой отправки. Отметку о доставке
    // он ставит после ответа приложения, а приложение отвечает после фиксации.
    await vi.waitFor(async () => {
      const { messages } = (await stand.emulatorOperation(task.key))!;
      expect(
        messages.map(({ messageNumber, kind, sendCount, deliveredAt }) => ({
          messageNumber,
          kind,
          delayed: sendCount > 1,
          delivered: deliveredAt !== null,
        })),
      ).toEqual([
        { messageNumber: 1, kind: 'receipt', delayed: true, delivered: true },
        { messageNumber: 2, kind: 'result', delayed: true, delivered: true },
        { messageNumber: 2, kind: 'result', delayed: true, delivered: true },
      ]);
    }, UNTIL);

    const after = await stand.operatorCard(task.number);
    const fromMessages = infoOf(after)
      .filter((info) => info.source === 'message')
      .map(({ seq, kind, verdict }) => ({ seq, kind, verdict }));
    expect(fromMessages.toSorted((a, b) => a.seq - b.seq)).toEqual([
      { seq: 1, kind: 'receipt', verdict: 'stale' },
      { seq: 2, kind: 'result', verdict: 'duplicate' },
      { seq: 2, kind: 'result', verdict: 'duplicate' },
    ]);
    // Задание не изменилось: статус, версия карточки и хронология инициатора — прежние.
    expect(after.status).toBe('done');
    expect(after.version).toBe(before.version);
    expect((await stand.card(task.number)).timeline).toEqual(done.timeline);

    expect(await stand.emulatorOperation(task.key)).toMatchObject({ executionCount: 1 });
  });
});

type Attempt = ReturnType<typeof attemptsOf>[number];

/** Попытки задания из журнала обмена карточки оператора, старые первыми. */
function attemptsOf(card: OperatorTaskCard) {
  return card.journal.flatMap((entry) => (entry.type === 'attempt' ? [entry] : []));
}

/** Сведения исполнителя из журнала обмена: откуда пришли и с каким вердиктом. */
function infoOf(card: OperatorTaskCard) {
  return card.journal.flatMap((entry) =>
    entry.type === 'info'
      ? [
          {
            source: entry.source,
            ...(entry.source === 'attempt' && { attemptId: entry.attemptId }),
            seq: entry.seq,
            kind: entry.kind,
            verdict: entry.verdict,
          },
        ]
      : [],
  );
}

/** Момент через `seconds` секунд после `iso` — в том виде, в каком его отдаёт API. */
function secondsAfter(iso: string, seconds: number): string {
  return new Date(Date.parse(iso) + seconds * 1_000).toISOString();
}
