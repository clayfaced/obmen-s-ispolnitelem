import { z } from 'zod';
import type { ExecutorRules } from './demo-data.js';
import type { EmulatorOperation } from './demo-rows.js';

/** Сколько операций уходит в эмулятор одним запросом импорта (его предел — 1000). */
const IMPORT_CHUNK = 1_000;

const rulesSchema = z.object({
  executionDelaySeconds: z.number().int().min(0),
  amountLimitKopecks: z.number().int().positive(),
  blockedRecipientCodes: z.array(z.string()),
});

const importResultSchema = z.object({ imported: z.number().int(), skipped: z.number().int() });

/**
 * API пульта эмулятора для демо-данных (ADR-0019): готовность, его правила, импорт операций и сбои.
 * Адрес — тот же, что у исполнителя (`EXECUTOR_URL`): демо-данные заполняются только с эмулятором.
 */
export class EmulatorConsole {
  constructor(private readonly baseUrl: string) {}

  /** Ждёт, пока эмулятор ответит, что готов. Бросает ошибку, если не дождался. */
  async waitUntilReady(timeoutMs: number): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    let problem = 'нет ответа';
    while (Date.now() < deadline) {
      try {
        const response = await fetch(this.url('/health/ready'), {
          signal: AbortSignal.timeout(2_000),
        });
        if (response.ok) return;
        problem = `ответ ${response.status}`;
      } catch (error) {
        problem = error instanceof Error ? error.message : String(error);
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error(
      `Эмулятор ${this.baseUrl} не готов за ${timeoutMs / 1000} с (${problem}): демо-данные не заполнены`,
    );
  }

  /** Правила, которые действуют на эмуляторе: заблокированные получатели, лимит, задержка. */
  async rules(): Promise<ExecutorRules> {
    return rulesSchema.parse(await this.request('GET', '/console/api/settings'));
  }

  /** Импортирует операции пачками. Повтор с теми же ключами ничего не меняет. */
  async importOperations(operations: readonly EmulatorOperation[]): Promise<number> {
    let imported = 0;
    for (let start = 0; start < operations.length; start += IMPORT_CHUNK) {
      const result = importResultSchema.parse(
        await this.request('POST', '/console/api/operations/import', {
          operations: operations.slice(start, start + IMPORT_CHUNK),
        }),
      );
      imported += result.imported;
    }
    return imported;
  }

  /** Включает сбой пульта для ключа операции до выключения (ADR-0010). */
  async enableFault(fault: { kind: 'unavailable'; operationKey: string }): Promise<void> {
    await this.request('POST', '/console/api/faults', fault);
  }

  private url(path: string): URL {
    return new URL(path, this.baseUrl);
  }

  private async request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
    const response = await fetch(this.url(path), {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `Эмулятор ответил ${response.status} на ${method} ${path}: ${text.slice(0, 500)}`,
      );
    }
    return JSON.parse(text) as unknown;
  }
}
