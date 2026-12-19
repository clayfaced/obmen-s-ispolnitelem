import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import type { LogRecord } from './support/run-entrypoint.js';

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
      ['Задание создано'],
      ['Исполнитель принял задание'],
      [
        `Выплата произведена: платёжный документ ${done.result?.paymentDocument}, исполнено в `,
        { at: done.result?.executedAt },
      ],
    ]);

    // Каждая попытка и каждый запрос состояния — в журнале действий от имени «Системы».
    const exchange = await stand.db
      .selectFrom('audit_log')
      .select(['action', 'actor_id', 'summary'])
      .where('task_number', '=', created.number)
      .where('action', 'in', ['attempt', 'status_query'])
      .orderBy('id')
      .execute();
    const [attempts, queries] = await Promise.all([
      stand.db
        .selectFrom('attempts')
        .select('id')
        .where('task_number', '=', created.number)
        .execute(),
      stand.db
        .selectFrom('status_queries')
        .select('id')
        .where('task_number', '=', created.number)
        .execute(),
    ]);
    expect(exchange.filter((entry) => entry.action === 'attempt')).toHaveLength(attempts.length);
    expect(exchange.filter((entry) => entry.action === 'status_query')).toHaveLength(
      queries.length,
    );
    expect(exchange.every((entry) => entry.actor_id === null)).toBe(true);
    // Квитанцию может раньше ответа на попытку принести сообщение исполнителя — тогда это повтор.
    expect(exchange[0]?.summary).toMatch(/^Попытка № 1: квитанция — (применено|повтор)$/);

    // Результат применён один раз: сообщением исполнителя или запросом состояния, что пришло раньше.
    const results = await stand.db
      .selectFrom('executor_info')
      .select('verdict')
      .where('task_number', '=', created.number)
      .where('kind', '=', 'result')
      .execute();
    expect(results.filter((info) => info.verdict === 'applied')).toHaveLength(1);
  });

  it('пакет из 24 заданий при двух процессах: каждая операция исполнена один раз, попытки одного задания не пересекаются', async () => {
    // Исполнитель сначала недоступен: у каждого задания несколько попыток, и оба процесса
    // берут задания из одной очереди.
    await stand.stopEmulator();
    const created = await Promise.all(Array.from({ length: 24 }, () => stand.createTask()));
    const numbers = created.map((card) => card.number);

    await vi.waitFor(
      () => {
        const failed = new Set(
          attemptLogs()
            .filter((record) => record.msg === 'Попытка: временный сбой')
            .map((record) => record.taskNumber),
        );
        expect(numbers.filter((number) => !failed.has(number))).toEqual([]);
      },
      { timeout: 20_000, interval: 250 },
    );
    await stand.startEmulator();

    await vi.waitFor(
      async () => {
        const cards = await Promise.all(numbers.map((number) => stand.card(number)));
        expect(cards.filter((card) => card.status !== 'done').map((card) => card.number)).toEqual(
          [],
        );
      },
      { timeout: 30_000, interval: 500 },
    );

    for (const number of numbers) {
      const operation = await stand.emulatorOperation(await stand.operationKey(number));
      expect(operation, `задание № ${number}`).toMatchObject({ executionCount: 1 });
    }

    const attempts = await stand.db
      .selectFrom('attempts')
      .select(['task_number', 'attempt_number', 'started_at', 'outcome', 'outcome_at'])
      .where('task_number', 'in', numbers)
      .orderBy('task_number')
      .orderBy('started_at')
      .execute();
    expect(attempts.filter((attempt) => ['sending', 'unknown'].includes(attempt.outcome))).toEqual(
      [],
    );
    for (const number of numbers) {
      const own = attempts.filter((attempt) => attempt.task_number === number);
      expect(own.length, `попыток у задания № ${number}`).toBeGreaterThanOrEqual(2);
      own.slice(1).forEach((next, index) => {
        const previous = own[index]!;
        expect(previous.outcome_at!.getTime()).toBeLessThanOrEqual(next.started_at.getTime());
        expect(next.attempt_number).toBe(previous.attempt_number + 1);
      });
    }

    // Задания разобрали оба процесса.
    for (const worker of stand.workers) {
      const own = worker.logs().filter((record) => numbers.includes(record.taskNumber as number));
      expect(own.length).toBeGreaterThan(0);
    }
  });

  it('в логах обмена есть номер задания, ключ операции и идентификатор попытки', () => {
    const records = attemptLogs();

    expect(records.length).toBeGreaterThan(0);
    for (const record of records) {
      expect(record).toMatchObject({ service: 'worker' });
      expect(typeof record.taskNumber).toBe('number');
      expect(record.operationKey).toMatch(/^[0-9a-f-]{36}$/);
      expect(record.attemptId).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  /** Записи об исходах попыток в логах обоих фоновых процессов. */
  function attemptLogs(): LogRecord[] {
    return stand.workers
      .flatMap((worker) => worker.logs())
      .filter((record) => record.msg.startsWith('Попытка: '));
  }
});
