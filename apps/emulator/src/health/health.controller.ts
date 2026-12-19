import { Controller, Get, HttpCode, Inject, ServiceUnavailableException } from '@nestjs/common';
import { sql } from 'kysely';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';

interface HealthResponse {
  status: 'ok' | 'unavailable';
}

/** Проверки живости для compose: процесс жив и процесс готов работать с БД. */
@Controller('health')
export class HealthController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get('live')
  @HttpCode(200)
  live(): HealthResponse {
    return { status: 'ok' };
  }

  @Get('ready')
  @HttpCode(200)
  async ready(): Promise<HealthResponse> {
    try {
      await sql`select 1`.execute(this.db);
    } catch {
      throw new ServiceUnavailableException({ status: 'unavailable' } satisfies HealthResponse);
    }
    return { status: 'ok' };
  }
}
