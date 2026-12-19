import { type APIRequestContext, expect } from '@playwright/test';
import { EMULATOR_URL } from './stand.js';

/** Правила исполнителя, которые действуют сейчас (`GET /console/api/settings`). */
export interface ExecutorRules {
  executionDelaySeconds: number;
  amountLimitKopecks: number;
  blockedRecipientCodes: string[];
}

/** Операция исполнителя на пульте эмулятора. */
export interface EmulatorOperation {
  operationKey: string;
  state: string;
  executionCount: number;
  recipient: { code: string; name: string };
  amountKopecks: number;
  purpose: string;
  result: { paymentDocumentNumber: string; executedAt: string } | null;
}

/**
 * API пульта эмулятора. Итог обмена сверяется по эмулятору, а не только по данным приложения:
 * номер платёжного документа и счётчик исполнений знает только исполнитель.
 */
export class EmulatorConsole {
  constructor(
    private readonly request: APIRequestContext,
    private readonly baseUrl = EMULATOR_URL,
  ) {}

  async rules(): Promise<ExecutorRules> {
    return this.get<ExecutorRules>('/console/api/settings');
  }

  /** Операции с этим назначением среди последних полученных. */
  async operationsWithPurpose(purpose: string): Promise<EmulatorOperation[]> {
    const { items } = await this.get<{ items: EmulatorOperation[] }>(
      '/console/api/operations?limit=100',
    );
    return items.filter((operation) => operation.purpose === purpose);
  }

  private async get<T>(path: string): Promise<T> {
    const response = await this.request.get(new URL(path, this.baseUrl).href);
    await expect(response, `Пульт эмулятора ${this.baseUrl} отвечает на ${path}`).toBeOK();
    return (await response.json()) as T;
  }
}
