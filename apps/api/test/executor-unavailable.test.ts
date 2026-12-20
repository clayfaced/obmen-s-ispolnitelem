import { operatorQueueSchema, type OperatorTaskCard } from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { emulatorConsole } from './support/emulator-console.js';
import { type ExchangeStand, startExchangeStand } from './support/exchange-stand.js';
import { http } from './support/http.js';
import { UNTIL } from './support/wait.js';

/** Сколько запросов подряд исполнитель недоступен. */
const UNAVAILABLE_FOR = 5;

/** Потолок паузы автоповтора на стенде, с. */
const RETRY_PAUSE_MAX_SECONDS = 4;

/** Пауза после сбоя попытки № n: от 1 с удвоением — 1, 2, 4, дальше потолок (ADR-0007). */
const pauseAfterAttempt = (attemptNumber: number) =>
  [1, 2, 4][attemptNumber - 1] ?? RETRY_PAUSE_MAX_SECONDS;

/**
 * Порог «Долго не доставляется», с. Первый сбой случается в первую секунду, серия длится
 * больше 10 с: порог с запасом и после первого сбоя, и до конца серии.
 */
const SLOW_DELIVERY_AFTER_SECONDS = 8;

/**
 * Запас на сам запрос в верхнем окне «прочитать до порога» (≥ 1,5–2 с): чтение начинается не
 * позже чем за столько до порога. Первый сбой — в первую секунду, так что обычно запас ~6 с.
 */
const REQUEST_MARGIN_MS = 2_000;

/**
 * Уровень 3 (ADR-0022): исполнитель недоступен — сбой «недоступность» на пульте эмулятора,
 * два фоновых процесса отдельными процессами ОС. Итог обмена — по счётчику исполнений эмулятора.
 */
describe('Исполнитель недоступен', () => {
  let stand: ExchangeStand;

  beforeAll(async () => {
    stand = await startExchangeStand({
      env: {
        RETRY_PAUSE_MIN_SECONDS: '1',
        RETRY_PAUSE_MAX_SECONDS: String(RETRY_PAUSE_MAX_SECONDS),
        SLOW_DELIVERY_AFTER_SECONDS: String(SLOW_DELIVERY_AFTER_SECONDS),
      },
    });
  });

  afterAll(async () => {
    await stand?.close();
  });

  it('недоступность на N запросов: автоповторы с паузой, растущей удвоением до потолка; после порога — «Долго не доставляется» и «Оператор в курсе»; квитанция убирает задание из очереди, операция исполнена один раз', async () => {
    const emulator = emulatorConsole(stand.executorUrl);
    // Ключ операции появляется при создании задания, а фоновый процесс берёт задание сразу.
    // Пока сбой для ключа не включён, исполнитель недоступен для всех: сбой для ключа срабатывает
    // раньше общего, поэтому серия — одна-две попытки до него и ещё N.
    const everyone = await emulator.enableFault({ kind: 'unavailable' });
    const created = await stand.createTask();
    const key = await stand.operationKey(created.number);
    await emulator.enableFault({ kind: 'unavailable', operationKey: key, count: UNAVAILABLE_FOR });
    await emulator.disableFault(everyone);

    // Первый сбой: началась серия, следующая попытка — по паузе.
    const failing = await vi.waitFor(async () => {
      const card = await stand.operatorCard(created.number);
      expect(attemptsOf(card)[0]?.outcome).toBe('temporary_failure');
      return card;
    }, UNTIL);
    const first = attemptsOf(failing)[0]!;
    expect(first.failureDetail).toBe('Ответ 503: unavailable — Исполнитель недоступен');
    expect(failing).toMatchObject({
      status: 'sending',
      techState: 'awaiting_attempt',
      failingSince: first.outcomeAt,
    });

    const slowAt = Date.parse(failing.techStateSince) + SLOW_DELIVERY_AFTER_SECONDS * 1_000;
    expect(Date.now() + REQUEST_MARGIN_MS, 'до порога остался запас на запрос').toBeLessThan(
      slowAt,
    );
    const early = await stand.card(created.number);
    expect(Date.now(), 'карточка инициатора прочитана раньше порога').toBeLessThan(slowAt);
    expect(early.text).toEqual([
      'Исполнитель недоступен ',
      { since: first.outcomeAt },
      ', повторяем автоматически.',
    ]);

    // Карточка оператора между попытками на потолке паузы: начало серии сбоев, сами сбои
    // в журнале обмена и срок следующей попытки — момент сбоя плюс пауза.
    const between = await vi.waitFor(async () => {
      const card = await stand.operatorCard(created.number);
      const last = attemptsOf(card).at(-1);
      expect(last?.outcome).toBe('temporary_failure');
      expect(last?.attemptNumber).toBeGreaterThanOrEqual(3);
      return card;
    }, UNTIL);
    const series = attemptsOf(between);
    const latest = series.at(-1)!;
    expect(series.every((attempt) => attempt.outcome === 'temporary_failure')).toBe(true);
    expect(between.failingSince).toBe(first.outcomeAt);
    expect(between.nextAction).toEqual({
      kind: 'attempt',
      at: secondsAfter(latest.outcomeAt!, pauseAfterAttempt(latest.attemptNumber)),
    });

    // После порога: задание в «Долго не доставляется», инициатору — «Оператор в курсе».
    const slow = await vi.waitFor(async () => {
      const item = (await slowDelivery()).find((entry) => entry.task?.number === created.number);
      expect(item).toBeDefined();
      return item!;
    }, UNTIL);
    expect(slow.since).toBe(secondsAfter(failing.techStateSince, SLOW_DELIVERY_AFTER_SECONDS));
    const late = await stand.card(created.number);
    expect(late.status).toBe('sending');
    expect(late.text).toEqual([
      'Исполнитель недоступен ',
      { since: first.outcomeAt },
      ', повторяем автоматически. Оператор в курсе.',
    ]);

    // Сбой исчерпан: попытка получает квитанцию, задание уходит из очереди само.
    await vi.waitFor(
      async () => expect((await stand.card(created.number)).status).not.toBe('sending'),
      UNTIL,
    );
    expect((await slowDelivery()).map((entry) => entry.task?.number)).not.toContain(created.number);
    await vi.waitFor(
      async () => expect((await stand.card(created.number)).status).toBe('done'),
      UNTIL,
    );

    // Задание могло стать «Выполнено» сообщением исполнителя, пока ответ на последнюю попытку
    // ещё в пути: попытки сверяются, когда у всех есть исход.
    const settled = await vi.waitFor(async () => {
      const card = await stand.operatorCard(created.number);
      expect(attemptsOf(card).filter((attempt) => attempt.outcome === 'sending')).toEqual([]);
      return card;
    }, UNTIL);
    expect(settled.failingSince).toBeNull();
    const attempts = attemptsOf(settled);
    const failed = attempts.slice(0, -1);
    expect(failed.length).toBeGreaterThanOrEqual(UNAVAILABLE_FOR);
    expect(failed.map((attempt) => attempt.outcome)).toEqual(failed.map(() => 'temporary_failure'));
    expect(attempts.at(-1)?.outcome).toBe('receipt');
    // Каждая следующая попытка начата не раньше, чем истекла пауза после сбоя предыдущей.
    for (const [index, next] of attempts.slice(1).entries()) {
      const previous = attempts[index]!;
      expect(
        Date.parse(next.at) - Date.parse(previous.outcomeAt!),
        `пауза после попытки № ${previous.attemptNumber}`,
      ).toBeGreaterThanOrEqual(pauseAfterAttempt(previous.attemptNumber) * 1_000);
    }

    expect(await stand.emulatorOperation(key)).toMatchObject({
      state: 'executed',
      executionCount: 1,
    });
  });

  /** Элементы группы «Долго не доставляется» очереди оператора. */
  async function slowDelivery() {
    const response = await http(stand.api.app)
      .get('/api/operator/queue')
      .set('Cookie', stand.operator);
    const groups = operatorQueueSchema.parse(response.body).groups;
    return groups.find((group) => group.reason === 'slow_delivery')?.items ?? [];
  }
});

/** Попытки задания из журнала обмена карточки оператора, старые первыми. */
function attemptsOf(card: OperatorTaskCard) {
  return card.journal.flatMap((entry) => (entry.type === 'attempt' ? [entry] : []));
}

/** Момент через `seconds` секунд после `iso` — в том виде, в каком его отдаёт API. */
function secondsAfter(iso: string, seconds: number): string {
  return new Date(Date.parse(iso) + seconds * 1_000).toISOString();
}
