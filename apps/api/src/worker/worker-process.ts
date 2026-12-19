import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from '@nestjs/common';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';

/** Жизненный цикл фонового процесса: запуск и остановка с записью в лог. */
@Injectable()
export class WorkerProcess implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(WorkerProcess.name);
  private keepAlive: NodeJS.Timeout | undefined;

  constructor(@Inject(SETTINGS) private readonly settings: Settings) {}

  onApplicationBootstrap(): void {
    // У процесса нет HTTP-сервера: таймер держит его запущенным до сигнала остановки.
    this.keepAlive = setInterval(() => undefined, 2 ** 31 - 1);
    this.logger.log(
      { profile: this.settings.profile, worker: this.settings.worker },
      'Фоновый процесс запущен',
    );
  }

  onApplicationShutdown(): void {
    clearInterval(this.keepAlive);
    this.logger.log('Фоновый процесс остановлен');
  }
}
