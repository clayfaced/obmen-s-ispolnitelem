import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { describeIssues } from '../contract/attempt-request.js';
import { FAULT_KINDS, type FaultKind } from '../db/schema.js';
import { type FaultRow, FaultsService } from '../faults/faults.service.js';

/** Сбои с задержкой: у них задержка обязательна, у остальных её нет. */
const DELAYED: readonly FaultKind[] = ['result_delay', 'attempt_delay'];

const EnableFault = z
  .object({
    kind: z.enum(FAULT_KINDS),
    /** Ключ операции. Пусто — сбой для всех операций. */
    operationKey: z.uuid().nullish(),
    /** Сколько срабатываний. Пусто — до выключения. */
    count: z.int().min(1).max(1_000_000).nullish(),
    delaySeconds: z.int().min(1).max(86_400).nullish(),
  })
  .superRefine((fault, ctx) => {
    const delayed = DELAYED.includes(fault.kind);
    if (delayed && fault.delaySeconds == null) {
      ctx.addIssue({ code: 'custom', path: ['delaySeconds'], message: 'задержка обязательна' });
    }
    if (!delayed && fault.delaySeconds != null) {
      ctx.addIssue({
        code: 'custom',
        path: ['delaySeconds'],
        message: 'задержка бывает только у задержки результата и задержки попытки',
      });
    }
  });

/** Идентификатор сбоя — integer PostgreSQL. */
const MAX_ID = 2_147_483_647;

/** Сбой на пульте. */
export interface ConsoleFault {
  id: number;
  kind: FaultKind;
  /** Пусто — для всех операций. */
  operationKey: string | null;
  /** Сколько срабатываний осталось. Пусто — до выключения. */
  remaining: number | null;
  delaySeconds: number | null;
  enabledAt: string;
}

/** Сбои пульта (ADR-0010): включение, список действующих и выключение. */
@Controller('console/api/faults')
export class FaultsController {
  constructor(private readonly faults: FaultsService) {}

  @Get()
  async list(): Promise<{ items: ConsoleFault[] }> {
    return { items: (await this.faults.list()).map(toConsoleFault) };
  }

  @Post()
  async enable(@Body() body: unknown): Promise<ConsoleFault> {
    const request = EnableFault.safeParse(body);
    if (!request.success) {
      throw new BadRequestException(`Сбой не включён: ${describeIssues(request.error)}`);
    }
    const { kind, operationKey, count, delaySeconds } = request.data;
    return toConsoleFault(
      await this.faults.enable({
        kind,
        operationKey: operationKey ?? null,
        count: count ?? null,
        delaySeconds: delaySeconds ?? null,
      }),
    );
  }

  @Delete(':id')
  @HttpCode(204)
  async disable(@Param('id', ParseIntPipe) id: number): Promise<void> {
    const known = id >= 1 && id <= MAX_ID && (await this.faults.disable(id));
    if (!known) throw new NotFoundException('Такого сбоя нет');
  }

  @Delete()
  @HttpCode(204)
  disableAll(): Promise<void> {
    return this.faults.disableAll();
  }
}

function toConsoleFault(row: FaultRow): ConsoleFault {
  return {
    id: row.id,
    kind: row.kind,
    operationKey: row.operation_key,
    remaining: row.remaining,
    delaySeconds: row.delay_seconds,
    enabledAt: row.enabled_at.toISOString(),
  };
}
