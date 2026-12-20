import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { startTestEmulator, type TestEmulator } from './support/emulator.js';
import { isoTime, someText } from './support/matchers.js';

interface FaultsList {
  items: { id: number; kind: string; operationKey: string | null }[];
}

describe('API пульта: включение и выключение сбоев', () => {
  let emulator: TestEmulator;

  beforeAll(async () => {
    emulator = await startTestEmulator();
  });

  afterEach(async () => {
    await emulator.consoleDelete('/faults');
  });

  afterAll(async () => {
    await emulator.close();
  });

  const faults = async () => ((await emulator.console('/faults')).body as FaultsList).items;

  it('включённый сбой виден в списке действующих, выключенный пропадает', async () => {
    const key = randomUUID();

    const enabled = await emulator.consolePost('/faults', {
      kind: 'result_delay',
      operationKey: key,
      count: 3,
      delaySeconds: 30,
    });

    expect(enabled.status).toBe(201);
    const fault = {
      id: expect.any(Number) as number,
      kind: 'result_delay',
      operationKey: key,
      remaining: 3,
      delaySeconds: 30,
      enabledAt: isoTime,
    };
    expect(enabled.body).toEqual(fault);
    expect(await faults()).toEqual([fault]);

    const disabled = await emulator.consoleDelete(`/faults/${(enabled.body as { id: number }).id}`);

    expect(disabled.status).toBe(204);
    expect(await faults()).toEqual([]);
  });

  it('без числа срабатываний сбой действует до выключения, без ключа — для всех операций', async () => {
    const enabled = await emulator.consolePost('/faults', { kind: 'unavailable' });

    expect(enabled.body).toMatchObject({
      kind: 'unavailable',
      operationKey: null,
      remaining: null,
      delaySeconds: null,
    });
  });

  it('повторное включение того же сбоя для той же области заменяет прежнее', async () => {
    const key = randomUUID();
    await emulator.consolePost('/faults', { kind: 'format_error', count: 1 });
    await emulator.consolePost('/faults', { kind: 'format_error', operationKey: key, count: 1 });

    await emulator.consolePost('/faults', { kind: 'format_error', count: 5 });

    expect(
      (await faults()).map((f) => [f.kind, f.operationKey, (f as { remaining: number }).remaining]),
    ).toEqual([
      ['format_error', null, 5],
      ['format_error', key, 1],
    ]);
  });

  it('«выключить все» снимает все действующие сбои', async () => {
    await emulator.consolePost('/faults', { kind: 'unavailable', count: 2 });
    await emulator.consolePost('/faults', { kind: 'garbled_message', operationKey: randomUUID() });

    const response = await emulator.consoleDelete('/faults');

    expect(response.status).toBe(204);
    expect(await faults()).toEqual([]);
  });

  it.each([
    ['незнакомый сбой', { kind: 'power_outage' }],
    ['ключ операции не UUID', { kind: 'unavailable', operationKey: 'не-ключ' }],
    ['число срабатываний не целое', { kind: 'unavailable', count: 1.5 }],
    ['число срабатываний меньше 1', { kind: 'unavailable', count: 0 }],
    ['задержке результата не задана задержка', { kind: 'result_delay' }],
    ['задержке попытки не задана задержка', { kind: 'attempt_delay', count: 1 }],
    ['задержка у сбоя без задержки', { kind: 'format_error', delaySeconds: 5 }],
  ])('неверный запрос (%s) — 400 с объяснением, сбой не включён', async (_, body) => {
    const response = await emulator.consolePost('/faults', body);

    expect(response.status).toBe(400);
    expect(response.body).toMatchObject({ message: someText });
    expect(await faults()).toEqual([]);
  });

  it('выключение незнакомого сбоя — 404', async () => {
    expect((await emulator.consoleDelete('/faults/999999')).status).toBe(404);
  });
});
