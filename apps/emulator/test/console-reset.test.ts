import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { attemptBody, startTestEmulator, type TestEmulator } from './support/emulator.js';
import { someText } from './support/matchers.js';

describe('Сброс состояния эмулятора через API пульта', () => {
  describe('сброс разрешён настройкой', () => {
    let emulator: TestEmulator;

    beforeAll(async () => {
      emulator = await startTestEmulator({ CONSOLE_RESET_ENABLED: 'true' });
    });

    afterAll(async () => {
      await emulator.close();
    });

    it('операции, попытки, сообщения и сбои удаляются; ключ операции снова неизвестен', async () => {
      const key = randomUUID();
      await emulator.attempt(key, attemptBody({ attemptNumber: 1 }));
      await emulator.consolePost('/faults', { kind: 'unavailable', operationKey: randomUUID() });

      const reset = await emulator.consolePost('/reset', {});

      expect(reset.status).toBe(204);
      expect((await emulator.console('/operations')).body).toEqual({ total: 0, items: [] });
      expect((await emulator.console('/faults')).body).toEqual({ items: [] });
      expect((await emulator.state(key)).status).toBe(404);

      await emulator.attempt(key, attemptBody({ attemptNumber: 2 }));

      expect((await emulator.console(`/operations/${key}`)).body).toMatchObject({
        attempts: [expect.objectContaining({ attemptNumber: 2, outcome: 'registered' }) as unknown],
      });
    });
  });

  describe('сброс не разрешён (по умолчанию)', () => {
    let emulator: TestEmulator;

    beforeAll(async () => {
      emulator = await startTestEmulator();
    });

    afterAll(async () => {
      await emulator.close();
    });

    it('403 с объяснением, состояние не меняется', async () => {
      const key = randomUUID();
      await emulator.attempt(key, attemptBody());

      const reset = await emulator.consolePost('/reset', {});

      expect(reset.status).toBe(403);
      expect(reset.body).toMatchObject({ message: someText });
      expect((await emulator.state(key)).status).toBe(200);
    });
  });
});
