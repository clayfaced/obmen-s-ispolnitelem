import { describe, expect, it } from 'vitest';
import { DEMO_RECIPIENTS } from '../src/recipients/demo-recipients.js';
import { type DemoInput, generateDemoData } from '../src/demo/demo-data.js';
import { testSettings } from './support/settings.js';

const input: DemoInput = {
  now: new Date('2026-12-19T09:30:00.000Z'),
  thresholds: testSettings({ DATABASE_URL: 'postgres://localhost/demo' }).thresholds,
  executorTimeoutMs: 10_000,
  initiators: [{ id: 1 }, { id: 2 }, { id: 3 }],
  operators: [{ id: 4 }, { id: 5 }],
  recipients: DEMO_RECIPIENTS.map((recipient, index) => ({ id: index + 1, ...recipient })),
  executor: {
    executionDelaySeconds: 10,
    amountLimitKopecks: 100_000_000,
    blockedRecipientCodes: ['RCP-018', 'RCP-024'],
  },
  firstIds: {
    task: 1,
    statusQuery: 1,
    message: 1,
    info: 1,
    queueRecord: 1,
    audit: 1,
    reconciliationRun: 1,
    reconciliationMismatch: 1,
  },
};

describe('Генератор демо-данных', () => {
  it('детерминирован: те же входные данные и зерно дают те же строки', () => {
    const first = generateDemoData(input);
    const second = generateDemoData(input);

    expect(second).toEqual(first);
  });

  it('другое зерно даёт другие задания', () => {
    const first = generateDemoData(input);
    const other = generateDemoData({ ...input, seed: 7 });

    expect(other.tasks.map((task) => task.operation_key)).not.toEqual(
      first.tasks.map((task) => task.operation_key),
    );
  });

  it('все даты — в последние 30 дней до момента заполнения', () => {
    const { tasks, auditLog } = generateDemoData(input);
    const now = input.now.getTime();
    const from = now - 30 * 24 * 60 * 60 * 1000;
    const times = [
      ...tasks.map((task) => new Date(task.created_at as Date).getTime()),
      ...auditLog.map((entry) => new Date(entry.at as Date).getTime()),
    ];

    expect(times.reduce((min, time) => Math.min(min, time))).toBeGreaterThanOrEqual(from);
    expect(times.reduce((max, time) => Math.max(max, time))).toBeLessThanOrEqual(now);
  });
});
