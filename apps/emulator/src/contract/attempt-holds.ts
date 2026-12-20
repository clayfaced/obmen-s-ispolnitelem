import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, type OnModuleDestroy } from '@nestjs/common';

/**
 * Попытки, которые держит сбой «задержка попытки» (ADR-0010). При остановке эмулятора они
 * отпускаются сразу и остаются без ответа: иначе остановка ждала бы конца задержки.
 */
@Injectable()
export class AttemptHolds implements OnModuleDestroy {
  private readonly stopping = new AbortController();

  /** Ждёт `ms`. `false` — эмулятор останавливается, попытку дальше не обрабатывать. */
  async hold(ms: number): Promise<boolean> {
    try {
      await sleep(ms, undefined, { signal: this.stopping.signal });
      return true;
    } catch {
      return false;
    }
  }

  onModuleDestroy(): void {
    this.stopping.abort();
  }
}
