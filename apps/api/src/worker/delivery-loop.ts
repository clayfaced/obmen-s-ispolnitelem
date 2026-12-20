import { writeFile } from 'node:fs/promises';
import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { DeliveryService, type Exchange } from '../exchange/delivery.service.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';

/**
 * Цикл фонового процесса (ADR-0020). Раз в `pollIntervalMs` берёт до `batchSize` заданий, срок
 * которых наступил, но не больше, чем свободных мест: одновременно идёт до `concurrency` обменов.
 * Обмены идут независимо от цикла.
 *
 * Остановка (SIGTERM → `app.close()`): процесс перестаёт брать новые задания и дожидается начатых
 * обменов, а только потом закрывается подключение к БД. Брошенную после SIGKILL попытку подберёт
 * другой процесс, когда истечёт аренда.
 */
@Injectable()
export class DeliveryLoop
  implements OnApplicationBootstrap, BeforeApplicationShutdown, OnApplicationShutdown
{
  private readonly logger = new Logger('Фоновый процесс');
  private readonly running = new Set<Promise<void>>();
  private stopping = false;
  private loop: Promise<void> = Promise.resolve();
  private wakeUp: (() => void) | null = null;

  constructor(
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly delivery: DeliveryService,
  ) {}

  onApplicationBootstrap(): void {
    this.logger.log(
      { profile: this.settings.profile, worker: this.settings.worker },
      'Фоновый процесс запущен',
    );
    this.loop = this.runLoop();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    this.wakeUp?.();
    await this.loop;
    if (this.running.size > 0) {
      this.logger.log(
        { exchanges: this.running.size },
        'Новые задания не берутся, дожидаемся начатых обменов',
      );
    }
    await Promise.allSettled(this.running);
  }

  onApplicationShutdown(): void {
    this.logger.log('Фоновый процесс остановлен');
  }

  private async runLoop(): Promise<void> {
    while (!this.stopping) {
      if (await this.tick()) await this.markAlive();
      await this.pause(this.settings.worker.pollIntervalMs);
    }
  }

  /** Один цикл; false — задания взять не удалось (например, БД недоступна). */
  private async tick(): Promise<boolean> {
    const { batchSize, concurrency } = this.settings.worker;
    const free = concurrency - this.running.size;
    if (free <= 0) return true;

    let exchanges: Exchange[];
    try {
      exchanges = await this.delivery.capture(Math.min(batchSize, free));
    } catch (error) {
      this.logger.error({ err: error }, 'Не удалось взять задания');
      return false;
    }
    for (const exchange of exchanges) {
      const run: Promise<void> = this.delivery
        .run(exchange)
        .catch((error: unknown) => {
          this.logger.error(
            { err: error, taskNumber: exchange.taskNumber, operationKey: exchange.operationKey },
            'Обмен прерван ошибкой: задание подберёт следующий захват после аренды',
          );
        })
        .finally(() => this.running.delete(run));
      this.running.add(run);
    }
    return true;
  }

  /** Проверка живости в compose: время последнего удачного цикла в файле. */
  private async markAlive(): Promise<void> {
    const file = this.settings.worker.heartbeatFile;
    if (file === null) return;
    try {
      await writeFile(file, new Date().toISOString());
    } catch (error) {
      this.logger.error({ err: error, file }, 'Не удалось отметить проверку живости');
    }
  }

  /** Пауза между циклами; остановка прерывает её сразу. */
  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wakeUp = null;
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wakeUp = done;
    });
  }
}
