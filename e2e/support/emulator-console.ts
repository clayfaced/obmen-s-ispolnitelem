import { type APIRequestContext, type APIResponse, expect } from '@playwright/test';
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

/** Виды сбоев пульта (`apps/emulator/src/db/schema.ts`, `FAULT_KINDS`). */
export type FaultKind =
  | 'unavailable'
  | 'response_lost'
  | 'duplicate_result'
  | 'result_delay'
  | 'attempt_delay'
  | 'garbled_message'
  | 'format_error'
  | 'contradictory_outcome'
  | 'no_idempotency';

/**
 * Сбой для одной операции. Ключ обязателен: сценарии идут параллельно на общем стенде,
 * и сбой «для всех операций» задел бы чужие задания.
 */
export interface OperationFault {
  kind: FaultKind;
  operationKey: string;
  /** Сколько раз сработать; без него — до выключения. */
  count?: number;
  /** Задержка — только у `result_delay` и `attempt_delay`, у них обязательна. */
  delaySeconds?: number;
}

/** Включённый сбой (`201` на `POST /console/api/faults`). */
export interface EmulatorFault extends OperationFault {
  id: number;
  remaining: number | null;
  enabledAt: string;
}

/**
 * API пульта эмулятора. Итог обмена сверяется по эмулятору, а не только по данным приложения:
 * номер платёжного документа и счётчик исполнений знает только исполнитель.
 */
export class EmulatorConsole {
  /** Сбои, которые включил этот экземпляр: их и только их выключает `disableOwnFaults`. */
  private readonly ownFaults = new Set<number>();

  constructor(
    private readonly request: APIRequestContext,
    private readonly baseUrl = EMULATOR_URL,
  ) {}

  async rules(): Promise<ExecutorRules> {
    return this.json<ExecutorRules>(await this.request.get(this.url('/console/api/settings')));
  }

  /** Операции с этим назначением среди последних полученных. */
  async operationsWithPurpose(purpose: string): Promise<EmulatorOperation[]> {
    const { items } = await this.json<{ items: EmulatorOperation[] }>(
      await this.request.get(this.url('/console/api/operations?limit=100')),
    );
    return items.filter((operation) => operation.purpose === purpose);
  }

  /** Операция по ключу; `null` — исполнитель её ещё не получал. */
  async operation(operationKey: string): Promise<EmulatorOperation | null> {
    const response = await this.request.get(this.url(`/console/api/operations/${operationKey}`));
    if (response.status() === 404) return null;
    return this.json<EmulatorOperation>(response);
  }

  /** Включает сбой для операции. Выключит его `disableOwnFaults` (фикстура — после сценария). */
  async enableFault(fault: OperationFault): Promise<EmulatorFault> {
    const response = await this.request.post(this.url('/console/api/faults'), { data: fault });
    const enabled = await this.json<EmulatorFault>(response, 201);
    this.ownFaults.add(enabled.id);
    return enabled;
  }

  /**
   * Выключает свои сбои. Сбой с `count` удаляется сам, когда исчерпан: `404` — тоже итог.
   * Общий `DELETE /console/api/faults` здесь нельзя: он снял бы сбои соседних сценариев
   * и демо-данных.
   */
  async disableOwnFaults(): Promise<void> {
    for (const id of this.ownFaults) {
      const response = await this.request.delete(this.url(`/console/api/faults/${id}`));
      expect([204, 404], `выключение сбоя ${id}`).toContain(response.status());
      this.ownFaults.delete(id);
    }
  }

  private url(path: string): string {
    return new URL(path, this.baseUrl).href;
  }

  private async json<T>(response: APIResponse, status?: number): Promise<T> {
    const path = new URL(response.url()).pathname;
    const ok = status === undefined ? response.ok() : response.status() === status;
    if (!ok) {
      expect(
        ok,
        `Пульт эмулятора ${this.baseUrl}, ${path}: ${response.status()} ${await response.text()}`,
      ).toBe(true);
    }
    return (await response.json()) as T;
  }
}
