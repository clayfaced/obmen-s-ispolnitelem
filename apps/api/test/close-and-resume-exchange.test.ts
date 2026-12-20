import { type OperatorTaskCard, operatorTaskCardSchema } from '@obmen/contracts';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { emulatorConsole } from './support/emulator-console.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { UNTIL } from './support/wait.js';

/** Сколько эмулятор держит попытку, которая успевает до срока, с. */
const SHORT_DELAY_SECONDS = 8;

/**
 * Уровень 3 (ADR-0022): «Считать выполненным», пока попытка задержана у исполнителя,
 * и «Возобновить доставку» — на приложении, двух фоновых процессах и настоящем эмуляторе.
 * Сбои включает пульт эмулятора для ключа операции; итог сверяется и по счётчику исполнений.
 */
describe('«Считать выполненным» и «Возобновить доставку» с эмулятором', () => {
  let stand: ExchangeStand;

  beforeAll(async () => {
    // Фоновые процессы запускает каждая проверка, когда сбой уже включён: иначе первая попытка
    // ушла бы раньше сбоя. Таймаут исполнителя и аренда длиннее задержки попытки на пульте.
    stand = await startExchangeStand({
      workers: 0,
      env: { EXECUTOR_TIMEOUT_MS: '30000', LEASE_SECONDS: '60' },
    });
  });

  afterEach(async () => {
    await emulatorConsole(stand.executorUrl).disableFaults();
    // Срок попытки у фоновых процессов каждой проверки свой: следующей они не достаются.
    for (const worker of stand.workers) worker.kill('SIGKILL');
    await Promise.all(stand.workers.map((worker) => worker.exited));
  });

  afterAll(async () => {
    await stand?.close();
  });

  async function startWorkers(env: Record<string, string> = {}) {
    await Promise.all([stand.startWorker(env), stand.startWorker(env)]);
  }

  /** Задание и ключ его операции: пульт включает сбои по ключу. */
  async function newTask() {
    const card = await stand.createTask();
    return { number: card.number, key: await stand.operationKey(card.number) };
  }

  function attemptsOf(card: OperatorTaskCard) {
    return card.journal.flatMap((entry) => (entry.type === 'attempt' ? [entry] : []));
  }

  /** Ждёт, пока фоновый процесс начнёт попытку: она в пути, исход ещё не записан. */
  async function attemptInFlight(number: number) {
    await vi.waitFor(async () => {
      const card = await stand.operatorCard(number);
      expect(attemptsOf(card).map((attempt) => attempt.outcome)).toEqual(['sending']);
    }, UNTIL);
  }

  async function operatorAction(number: number, route: string, body: object = {}) {
    const { version } = await stand.operatorCard(number);
    const response = await http(stand.api.app)
      .post(`/api/operator/tasks/${number}/${route}`)
      .set('Cookie', stand.operator)
      .send({ version, ...body });
    expect(response.status).toBe(200);
    return operatorTaskCardSchema.parse(response.body);
  }

  const considerDone = (number: number, reason: string) =>
    operatorAction(number, 'consider-done', { reason });

  it('попытка задержана меньше срока: исполнитель принял её уже после закрытия — «Сведения после закрытия», поздний результат делает задание «Выполнено», операция исполнена один раз', async () => {
    const task = await newTask();
    const pult = emulatorConsole(stand.executorUrl);
    await pult.enableFault({
      kind: 'attempt_delay',
      operationKey: task.key,
      count: 1,
      delaySeconds: SHORT_DELAY_SECONDS,
    });
    // Результат позже квитанции: квитанция по закрытому заданию успевает прийти первой.
    await pult.enableFault({
      kind: 'result_delay',
      operationKey: task.key,
      count: 1,
      delaySeconds: 5,
    });
    await startWorkers();
    await attemptInFlight(task.number);

    const closed = await considerDone(task.number, 'Выплачено платёжным поручением вручную');
    expect(closed).toMatchObject({ status: 'closed', techState: 'closed_without_receipt' });

    const done = await vi.waitFor(async () => {
      const card = await stand.operatorCard(task.number);
      expect(card.status).toBe('done');
      expect(attemptsOf(card).map((attempt) => attempt.outcome)).toEqual(['receipt']);
      return card;
    }, UNTIL);
    // Обе новости после закрытия — оператору: сначала квитанция, затем результат.
    expect(done.queueRecords.map(({ kind, summary }) => [kind, summary])).toEqual([
      ['after_close', 'Возможна двойная выплата · квитанция'],
      ['after_close', `Возможна двойная выплата · документ ${done.result?.paymentDocument}`],
    ]);
    expect(done.closure).toMatchObject({ reason: 'Выплачено платёжным поручением вручную' });
    expect(await stand.emulatorOperation(task.key)).toMatchObject({
      state: 'executed',
      executionCount: 1,
    });
    const initiatorCard = await stand.card(task.number);
    expect(initiatorCard.status).toBe('done');
    expect(initiatorCard.text.at(-1)).toMatch(
      /Раньше оператор закрывал задание без подтверждения, результат пришёл позже\.$/,
    );
  });

  it('попытка задержана дольше срока: операция не зарегистрирована, попыток больше нет, после срока с запасом запросы состояния завершены окончательным «такой операции нет»', async () => {
    const ttlSeconds = 4;
    const marginSeconds = 2;
    const task = await newTask();
    await emulatorConsole(stand.executorUrl).enableFault({
      kind: 'attempt_delay',
      operationKey: task.key,
      count: 1,
      delaySeconds: ttlSeconds + 3,
    });
    await startWorkers({
      ATTEMPT_TTL_SECONDS: String(ttlSeconds),
      ATTEMPT_TTL_MARGIN_SECONDS: String(marginSeconds),
    });
    await attemptInFlight(task.number);

    await considerDone(task.number, 'Исполнитель недоступен, выплата отменена');

    const finished = await vi.waitFor(async () => {
      const card = await stand.operatorCard(task.number);
      expect(card.notFoundFinalAt).not.toBeNull();
      return card;
    }, UNTIL);
    expect(finished).toMatchObject({
      status: 'closed',
      techState: 'closed_without_receipt',
      nextAction: null,
      queueRecords: [],
    });
    const [attempt, ...others] = attemptsOf(finished);
    expect(others).toEqual([]);
    expect(attempt?.outcome).toBe('attempt_expired');
    // Окончательный ответ получен позже срока попытки с запасом: она уже не могла дойти.
    const queries = finished.journal.flatMap((entry) =>
      entry.type === 'status_query' ? [entry] : [],
    );
    expect(queries.at(-1)?.outcome).toBe('not_found_final');
    expect(Date.parse(queries.at(-1)!.finishedAt)).toBeGreaterThan(
      Date.parse(attempt!.expiresAt) + marginSeconds * 1_000,
    );
    expect(await stand.emulatorOperation(task.key)).toBeNull();
    // Инициатор видит, кто закрыл задание (ADR-0008).
    expect((await stand.card(task.number)).closure).toMatchObject({
      reason: 'Исполнитель недоступен, выплата отменена',
      closedBy: 'Олег Миронов',
    });
  });

  it('«Возобновить доставку» задания, закрытого без квитанции: попытка сразу, задание «Выполнено», операция исполнена один раз', async () => {
    const task = await newTask();
    const pult = emulatorConsole(stand.executorUrl);
    const unavailable = await pult.enableFault({ kind: 'unavailable', operationKey: task.key });
    await startWorkers();
    await vi.waitFor(async () => {
      const card = await stand.operatorCard(task.number);
      expect(attemptsOf(card).map((attempt) => attempt.outcome)).toContain('temporary_failure');
    }, UNTIL);
    const closed = await considerDone(task.number, 'Исполнитель недоступен');
    expect(closed.techState).toBe('closed_without_receipt');

    // Исполнитель снова доступен; оператор возвращает задание в обмен.
    await pult.disableFault(unavailable);
    const resumed = await operatorAction(task.number, 'resume');
    expect(resumed).toMatchObject({
      status: 'sending',
      techState: 'awaiting_attempt',
      nextAction: { kind: 'attempt' },
      closure: null,
    });

    const done = await vi.waitFor(async () => {
      const card = await stand.operatorCard(task.number);
      expect(card.status).toBe('done');
      expect(attemptsOf(card).map((attempt) => attempt.outcome)).not.toContain('sending');
      return card;
    }, UNTIL);
    expect(attemptsOf(done).at(-1)).toMatchObject({ trigger: 'resume', outcome: 'receipt' });
    expect(done.queueRecords).toEqual([]);
    expect(await stand.emulatorOperation(task.key)).toMatchObject({
      state: 'executed',
      executionCount: 1,
    });
    const timeline = (await stand.card(task.number)).timeline.map((entry) => entry.kind);
    expect(timeline.slice(0, 3)).toEqual(['task_created', 'closed', 'resumed']);
  });
});
