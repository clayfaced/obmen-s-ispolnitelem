import { Controller, Get, HttpCode, Inject, Res } from '@nestjs/common';
import type { HealthResponse } from '@obmen/contracts';
import type { Response } from 'express';
import { sql } from 'kysely';
import { Public } from '../auth/access.js';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';

/** Проверки живости для compose: процесс жив и процесс готов работать с БД. */
@Controller('health')
@Public()
export class HealthController {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  @Get('live')
  @HttpCode(200)
  live(): HealthResponse {
    return { status: 'ok' };
  }

  /** Ответ проверки живости, а не ошибка API: `503` с телом по схеме `HealthResponse`. */
  @Get('ready')
  @HttpCode(200)
  async ready(@Res({ passthrough: true }) response: Response): Promise<HealthResponse> {
    try {
      await sql`select 1`.execute(this.db);
    } catch {
      response.status(503);
      return { status: 'unavailable' };
    }
    return { status: 'ok' };
  }
}
