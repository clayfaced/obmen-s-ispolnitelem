import { Inject, Injectable } from '@nestjs/common';
import type { AttemptOutcome, StatusQueryOutcome } from '../rules/index.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';
import {
  attemptResponseSchema,
  contractErrorSchema,
  infoFromOperation,
  operationStateSchema,
} from './executor-contract.js';

/** Тело попытки по контракту (ADR-0018). */
export interface AttemptRequest {
  attemptId: string;
  attemptNumber: number;
  expiresAt: Date;
  payout: {
    recipient: { code: string; name: string };
    amountKopecks: number;
    purpose: string;
  };
}

/** Ответ исполнителя, разобранный в исход для ядра правил, и всё, что нужно сохранить рядом. */
export interface ExecutorReply<Outcome> {
  outcome: Outcome;
  /** Исходный вид сведений: состояние операции, как его прислал исполнитель. */
  rawInfo: unknown;
  /** Тело ответа `2xx`, который не удалось разобрать: уходит в неразобранные сообщения. */
  unparsedBody: string | null;
  /** Код ответа; `null` — ответа не было: сетевая ошибка или таймаут. */
  httpStatus: number | null;
  /** Что пошло не так, одной строкой: для журнала обмена и лога. */
  detail: string | null;
  /**
   * Ответ `4xx`, которого нет в контракте, например неверный токен. Это временный сбой, но
   * настройку чинят люди, поэтому запись в лог — уровнем error.
   */
  misconfigured: boolean;
}

/** HTTP-ответ исполнителя или сбой связи. */
type Exchange = { ok: true; status: number; body: string } | { ok: false; detail: string };

/**
 * Клиент исполнителя: попытка и запрос состояния по контракту (ADR-0018). Написан по описанию
 * контракта, без общего кода с эмулятором. Токен — в `Authorization: Bearer …`, таймаут — из
 * настроек (10 с). Сетевая ошибка, таймаут, `5xx` и прочие `4xx` — временный сбой; `2xx`, который
 * не удалось разобрать, — исход «ответ не разобран».
 */
@Injectable()
export class ExecutorClient {
  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  async submitAttempt(
    operationKey: string,
    request: AttemptRequest,
  ): Promise<ExecutorReply<AttemptOutcome>> {
    const exchange = await this.send('POST', `/v1/operations/${operationKey}/attempts`, {
      ...request,
      expiresAt: request.expiresAt.toISOString(),
    });
    if (!exchange.ok) return temporaryFailure(exchange.detail);
    const { status, body } = exchange;

    if (isSuccess(status)) {
      const parsed = attemptResponseSchema.safeParse(parseJson(body));
      if (!parsed.success) return unparsed(status, body);
      const response = parsed.data;
      if (response.outcome === 'attempt_expired') {
        return {
          ...reply({ kind: 'attempt_expired' }, status),
          detail: 'Срок попытки истёк по часам исполнителя',
        };
      }
      const info = infoFromOperation(response.operation, operationKey);
      if (info === null) return unparsed(status, body);
      if (response.outcome === 'rejected') {
        if (info.kind !== 'rejection') return unparsed(status, body);
        return { ...reply({ kind: 'rejected', info }, status), rawInfo: response.operation };
      }
      return { ...reply({ kind: 'receipt', info }, status), rawInfo: response.operation };
    }

    const error = contractErrorSchema.safeParse(parseJson(body));
    if (status === 400 && error.success && error.data.error === 'format_error') {
      return { ...reply({ kind: 'format_error' }, status), detail: error.data.message ?? null };
    }
    return failureStatus(status, body);
  }

  async queryState(operationKey: string): Promise<ExecutorReply<StatusQueryOutcome>> {
    const exchange = await this.send('GET', `/v1/operations/${operationKey}`);
    if (!exchange.ok) return temporaryFailure(exchange.detail);
    const { status, body } = exchange;

    if (isSuccess(status)) {
      const parsed = operationStateSchema.safeParse(parseJson(body));
      const info = parsed.success ? infoFromOperation(parsed.data, operationKey) : null;
      if (info === null) return unparsed(status, body);
      return { ...reply({ kind: 'info_received', info }, status), rawInfo: parsed.data };
    }

    const error = contractErrorSchema.safeParse(parseJson(body));
    if (status === 404 && error.success && error.data.error === 'operation_not_found') {
      return reply({ kind: 'not_found' }, status);
    }
    return failureStatus(status, body);
  }

  private async send(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Exchange> {
    const { url, token, timeoutMs } = this.settings.executor;
    try {
      const response = await fetch(new URL(path, url), {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      return { ok: true, status: response.status, body: await response.text() };
    } catch (error) {
      return { ok: false, detail: describeNetworkError(error, timeoutMs) };
    }
  }
}

function isSuccess(status: number): boolean {
  return status >= 200 && status < 300;
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

function reply<Outcome>(outcome: Outcome, httpStatus: number | null): ExecutorReply<Outcome> {
  return {
    outcome,
    rawInfo: null,
    unparsedBody: null,
    httpStatus,
    detail: null,
    misconfigured: false,
  };
}

function temporaryFailure(detail: string): ExecutorReply<{ kind: 'temporary_failure' }> {
  return { ...reply({ kind: 'temporary_failure' as const }, null), detail };
}

function unparsed(status: number, body: string): ExecutorReply<{ kind: 'unparsed' }> {
  return {
    ...reply({ kind: 'unparsed' as const }, status),
    unparsedBody: body,
    detail: `Ответ ${status} не разобран`,
  };
}

/** `5xx` и прочие ответы — временный сбой; `4xx`, которых нет в контракте, — ещё и ошибка настройки. */
function failureStatus(status: number, body: string): ExecutorReply<{ kind: 'temporary_failure' }> {
  const error = contractErrorSchema.safeParse(parseJson(body));
  const explanation = error.success
    ? `: ${error.data.error}${error.data.message ? ` — ${error.data.message}` : ''}`
    : '';
  return {
    ...reply({ kind: 'temporary_failure' as const }, status),
    detail: `Ответ ${status}${explanation}`,
    misconfigured: status >= 400 && status < 500,
  };
}

function describeNetworkError(error: unknown, timeoutMs: number): string {
  if (error instanceof DOMException && error.name === 'TimeoutError') {
    return `Нет ответа за ${timeoutMs / 1000} с`;
  }
  const cause =
    error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
  const code = typeof cause?.code === 'string' ? cause.code : null;
  const message = error instanceof Error ? error.message : String(error);
  return `Сетевая ошибка: ${code ?? message}`;
}
