/** Сообщение исполнителя на пульте эмулятора: сколько раз отправлено и когда доставлено. */
export interface EmulatorMessage {
  messageNumber: number;
  kind: string;
  sendCount: number;
  deliveredAt: string | null;
}

/** Операция на пульте эмулятора — то, что проверки сверяют с приложением. */
export interface EmulatorOperation {
  operationKey: string;
  state: string;
  executionCount: number;
  result: { paymentDocumentNumber: string; executedAt: string } | null;
  rejection: { code: string; message: string } | null;
  messages: EmulatorMessage[];
}

/** API пульта эмулятора для проверок: один способ его звать. */
export interface EmulatorConsole {
  /** Операция по ключу; `null` — эмулятор её не получал. */
  operation(operationKey: string): Promise<EmulatorOperation | null>;
  /** Сколько всего операций у эмулятора. */
  operationsTotal(): Promise<number>;
}

export function emulatorConsole(executorUrl: string): EmulatorConsole {
  const get = async (path: string) => {
    const response = await fetch(`${executorUrl}/console/api${path}`);
    if (response.status !== 404 && !response.ok) {
      throw new Error(`Пульт эмулятора ответил ${response.status} на ${path}`);
    }
    return response;
  };
  return {
    async operation(operationKey) {
      const response = await get(`/operations/${operationKey}`);
      return response.status === 404 ? null : ((await response.json()) as EmulatorOperation);
    },
    async operationsTotal() {
      const response = await get('/operations?limit=1');
      return ((await response.json()) as { total: number }).total;
    },
  };
}
