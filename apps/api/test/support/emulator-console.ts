/** Сообщение исполнителя на пульте эмулятора: сколько раз отправлено и когда доставлено. */
export interface EmulatorMessage {
  messageNumber: number;
  kind: string;
  sendCount: number;
  deliveredAt: string | null;
  /** Сбои пульта, сработавшие на сообщении: `duplicate_result`, `garbled_message`… */
  faults: EmulatorFaultKind[];
}

/** Попытка, которую получил эмулятор. */
export interface EmulatorAttempt {
  attemptId: string;
  attemptNumber: number;
  outcome: 'registered' | 'known_state' | 'rejected' | 'attempt_expired' | 'format_error';
  /** Сбои пульта, сработавшие на попытке: `response_lost`, `attempt_delay`… */
  faults: EmulatorFaultKind[];
}

/** Операция в списке пульта эмулятора: состояние, счётчик исполнений, итог. */
export interface EmulatorOperationSummary {
  operationKey: string;
  state: string;
  executionCount: number;
  result: { paymentDocumentNumber: string; executedAt: string } | null;
  rejection: { code: string; message: string } | null;
}

/** Операция на пульте эмулятора — то, что проверки сверяют с приложением. */
export interface EmulatorOperation extends EmulatorOperationSummary {
  messages: EmulatorMessage[];
  attempts: EmulatorAttempt[];
}

/** Сколько операций пульт отдаёт в списке за один запрос. */
export const EMULATOR_LIST_LIMIT = 1000;

/** Сбои пульта эмулятора (ADR-0010). */
export type EmulatorFaultKind =
  | 'unavailable'
  | 'response_lost'
  | 'duplicate_result'
  | 'result_delay'
  | 'attempt_delay'
  | 'garbled_message'
  | 'format_error'
  | 'contradictory_outcome'
  | 'no_idempotency';

/** Сбой для включения на пульте. */
export interface EmulatorFault {
  kind: EmulatorFaultKind;
  /** Ключ операции. Без ключа — для всех операций. */
  operationKey?: string;
  /** Сколько срабатываний. Без числа — до выключения. */
  count?: number;
  /** Задержка — обязательна у `result_delay` и `attempt_delay`, у остальных её нет. */
  delaySeconds?: number;
}

/** Действующий сбой на пульте: `remaining` убывает с каждым срабатыванием, исчерпанный исчезает. */
export interface ActiveEmulatorFault {
  id: number;
  kind: EmulatorFaultKind;
  operationKey: string | null;
  /** Сколько срабатываний осталось; `null` — до выключения. */
  remaining: number | null;
}

/**
 * Операция для импорта на пульт (ADR-0019): так проверка задаёт у исполнителя состояние, которого
 * обменом не получить, — например, исполнение операции отклонённого у нас задания.
 */
export type ImportedOperation = {
  operationKey: string;
  recipient: { code: string; name: string };
  amountKopecks: number;
  purpose: string;
  registeredAt: string;
  attempts: [];
} & (
  | { state: 'accepted'; executeAt: string | null }
  | { state: 'executed'; result: { paymentDocumentNumber: string; executedAt: string } }
  | { state: 'rejected'; rejection: { code: string; message: string } }
);

/** API пульта эмулятора для проверок: один способ его звать. */
export interface EmulatorConsole {
  /** Операция по ключу; `null` — эмулятор её не получал. */
  operation(operationKey: string): Promise<EmulatorOperation | null>;
  /** Сколько всего операций у эмулятора. */
  operationsTotal(): Promise<number>;
  /**
   * Операции, в ключе которых есть эта часть, — одним снимком, не больше
   * {@link EMULATOR_LIST_LIMIT}; `total` — сколько их всего.
   */
  findOperations(keyPart: string): Promise<{ total: number; items: EmulatorOperationSummary[] }>;
  /** Импортирует операции; известные ключи пропускаются. */
  importOperations(operations: ImportedOperation[]): Promise<void>;
  /** Включает сбой и возвращает его идентификатор. Сбой того же вида и области заменяется. */
  enableFault(fault: EmulatorFault): Promise<number>;
  /** Действующие сбои. */
  faults(): Promise<ActiveEmulatorFault[]>;
  disableFault(id: number): Promise<void>;
  /** Выключает все сбои. */
  disableFaults(): Promise<void>;
}

export function emulatorConsole(executorUrl: string): EmulatorConsole {
  const call = async (path: string, init?: RequestInit) => {
    const response = await fetch(`${executorUrl}/console/api${path}`, init);
    if (response.status !== 404 && !response.ok) {
      const text = await response.text();
      throw new Error(`Пульт эмулятора ответил ${response.status} на ${path}: ${text}`);
    }
    return response;
  };
  const ok = async (path: string, init?: RequestInit) => {
    const response = await call(path, init);
    if (response.status === 404) throw new Error(`Пульт эмулятора ответил 404 на ${path}`);
    return response;
  };
  return {
    async operation(operationKey) {
      const response = await call(`/operations/${operationKey}`);
      return response.status === 404 ? null : ((await response.json()) as EmulatorOperation);
    },
    async operationsTotal() {
      const response = await ok('/operations?limit=1');
      return ((await response.json()) as { total: number }).total;
    },
    async findOperations(keyPart) {
      const query = new URLSearchParams({ key: keyPart, limit: String(EMULATOR_LIST_LIMIT) });
      const response = await ok(`/operations?${query.toString()}`);
      return (await response.json()) as { total: number; items: EmulatorOperationSummary[] };
    },
    async importOperations(operations) {
      await ok('/operations/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ operations }),
      });
    },
    async enableFault(fault) {
      const response = await ok('/faults', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(fault),
      });
      return ((await response.json()) as { id: number }).id;
    },
    async faults() {
      const response = await ok('/faults');
      return ((await response.json()) as { items: ActiveEmulatorFault[] }).items;
    },
    async disableFault(id) {
      await ok(`/faults/${id}`, { method: 'DELETE' });
    },
    async disableFaults() {
      await ok('/faults', { method: 'DELETE' });
    },
  };
}
