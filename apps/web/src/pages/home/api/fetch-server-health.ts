import { type HealthResponse, healthResponseSchema } from '@obmen/contracts';

/** Готов ли сервер: `/health/ready` отдаёт ответ по схеме из пакета контрактов. */
export async function fetchServerHealth(signal: AbortSignal): Promise<HealthResponse['status']> {
  try {
    const response = await fetch('/health/ready', { signal });
    const parsed = healthResponseSchema.safeParse(await response.json());
    return parsed.success ? parsed.data.status : 'unavailable';
  } catch (error) {
    if (signal.aborted) throw error;
    return 'unavailable';
  }
}
