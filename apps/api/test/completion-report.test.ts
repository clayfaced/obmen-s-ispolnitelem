import { apiErrorSchema, completionReportSchema, type TaskStatus } from '@obmen/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase } from '../src/db/database.js';
import { http } from './support/http.js';
import { DEMO_LOGINS, signIn } from './support/session.js';
import { insertTask } from './support/task-seeds.js';
import { startTestApi, type TestApi } from './support/test-api.js';

/** Период отчёта во всех проверках: 10–19 ноября по UTC, конец не включая. */
const FROM = '2026-11-10T00:00:00.000Z';
const TO = '2026-11-20T00:00:00.000Z';

describe('Отчёт о выполнении инициатора', () => {
  let api: TestApi;
  let initiator: string;
  let otherInitiator: string;
  let operator: string;
  /** Номера заданий набора по буквам. */
  const task: Record<string, number> = {};

  beforeAll(async () => {
    api = await startTestApi();
    const db = createDatabase(api.databaseUrl);
    try {
      /** Своё задание «Выполнено» с результатом: время исполнения — `executedAt`. */
      const done = (
        recipientCode: string,
        amountKopecks: number,
        paymentDocument: string,
        createdAt: string,
        executedAt: string,
        initiator: string = DEMO_LOGINS.initiator,
      ) =>
        insertTask(db, {
          initiator,
          recipientCode,
          amountKopecks,
          state: 'done',
          createdAt,
          updatedAt: executedAt,
          rules: { paymentDocument, executedAt: new Date(executedAt) },
        });

      // Время исполнения на границах и внутри периода; создано и раньше периода.
      task.A = await done('RCP-001', 1_000_00, 'ПД-101', '2026-11-09T20:00:00Z', FROM);
      task.B = await done(
        'RCP-002',
        250_50,
        'ПД-102',
        '2026-11-01T10:00:00Z',
        '2026-11-15T12:00:00Z',
      );
      // То же время исполнения, что у B: порядок — по номеру.
      task.B2 = await done(
        'RCP-003',
        1_00,
        'ПД-103',
        '2026-11-14T10:00:00Z',
        '2026-11-15T12:00:00Z',
      );
      task.C = await done(
        'RCP-003',
        99_999_99,
        'ПД-104',
        '2026-11-19T10:00:00Z',
        '2026-11-19T23:59:59.999Z',
      );
      // Вне периода: исполнено ровно в его конец, накануне начала, создано в периоде, а исполнено после.
      task.D = await done('RCP-001', 7_00, 'ПД-105', '2026-11-19T10:00:00Z', TO);
      task.E = await done(
        'RCP-001',
        8_00,
        'ПД-106',
        '2026-11-09T10:00:00Z',
        '2026-11-09T23:59:59.999Z',
      );
      task.F = await done(
        'RCP-001',
        9_00,
        'ПД-107',
        '2026-11-12T10:00:00Z',
        '2026-11-21T10:00:00Z',
      );

      // Не «Выполнено»: даже с временем исполнения в периоде в отчёт не попадает.
      for (const state of ['sending', 'accepted', 'rejected', 'closed'] satisfies TaskStatus[]) {
        task[state] = await insertTask(db, {
          initiator: DEMO_LOGINS.initiator,
          recipientCode: 'RCP-001',
          amountKopecks: 5_000_00,
          state,
          createdAt: '2026-11-11T10:00:00Z',
          updatedAt: '2026-11-12T10:00:00Z',
          rules: { paymentDocument: 'ПД-900', executedAt: new Date('2026-11-12T10:00:00Z') },
        });
      }

      // Чужое задание «Выполнено» в том же периоде.
      task.other = await done(
        'RCP-001',
        3_000_00,
        'ПД-201',
        '2026-11-11T10:00:00Z',
        '2026-11-12T10:00:00Z',
        DEMO_LOGINS.otherInitiator,
      );
    } finally {
      await db.destroy();
    }

    initiator = await signIn(api.app, DEMO_LOGINS.initiator);
    otherInitiator = await signIn(api.app, DEMO_LOGINS.otherInitiator);
    operator = await signIn(api.app, DEMO_LOGINS.operator);
  });

  afterAll(async () => {
    await api.close();
  });

  function report(query: string, cookie = initiator) {
    return http(api.app).get(`/api/initiator/report${query}`).set('Cookie', cookie);
  }

  const period = (from: string, to: string) =>
    `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;

  it('только свои задания «Выполнено», исполненные в периоде, по времени исполнения, и итог', async () => {
    const response = await report(period(FROM, TO));

    expect(response.status).toBe(200);
    const body = completionReportSchema.parse(response.body);
    expect(body.items).toEqual([
      {
        number: task.A,
        recipient: {
          id: expect.any(Number) as unknown,
          code: 'RCP-001',
          name: 'ООО «Северный ветер»',
        },
        amountKopecks: 1_000_00,
        paymentDocument: 'ПД-101',
        executedAt: '2026-11-10T00:00:00.000Z',
      },
      {
        number: task.B,
        recipient: {
          id: expect.any(Number) as unknown,
          code: 'RCP-002',
          name: 'АО «Речные линии»',
        },
        amountKopecks: 250_50,
        paymentDocument: 'ПД-102',
        executedAt: '2026-11-15T12:00:00.000Z',
      },
      {
        number: task.B2,
        recipient: { id: expect.any(Number) as unknown, code: 'RCP-003', name: 'ООО «Тёплый дом»' },
        amountKopecks: 1_00,
        paymentDocument: 'ПД-103',
        executedAt: '2026-11-15T12:00:00.000Z',
      },
      {
        number: task.C,
        recipient: { id: expect.any(Number) as unknown, code: 'RCP-003', name: 'ООО «Тёплый дом»' },
        amountKopecks: 99_999_99,
        paymentDocument: 'ПД-104',
        executedAt: '2026-11-19T23:59:59.999Z',
      },
    ]);
    // 1 000,00 + 250,50 + 1,00 + 99 999,99 = 101 251,49 ₽.
    expect(body.total).toEqual({ count: 4, amountKopecks: 10_125_149 });
  });

  it('итог совпадает с суммой строк', async () => {
    const body = completionReportSchema.parse(
      (await report(period('2026-11-01T00:00:00Z', '2026-12-01T00:00:00Z'))).body,
    );

    expect(body.items).toHaveLength(7);
    expect(body.total).toEqual({
      count: body.items.length,
      amountKopecks: body.items.reduce((sum, item) => sum + item.amountKopecks, 0),
    });
  });

  it('не попадают «Передаётся», «Принято исполнителем», «Отклонено», «Закрыто без подтверждения» и чужие', async () => {
    const wide = period('2026-01-01T00:00:00Z', '2027-01-01T00:00:00Z');

    const own = completionReportSchema.parse((await report(wide)).body);
    const theirs = completionReportSchema.parse((await report(wide, otherInitiator)).body);

    const ownNumbers = own.items.map((item) => item.number);
    for (const excluded of [task.sending, task.accepted, task.rejected, task.closed, task.other]) {
      expect(ownNumbers).not.toContain(excluded);
    }
    expect(theirs.items.map((item) => item.number)).toEqual([task.other]);
    expect(theirs.total).toEqual({ count: 1, amountKopecks: 3_000_00 });
  });

  it('период по времени исполнения в любом поясе: «с» включительно, «по» не включая', async () => {
    // 10 ноября 03:00 по Москве = 10 ноября 00:00 UTC; 15 ноября 15:00 по Москве = 12:00 UTC.
    const body = completionReportSchema.parse(
      (await report(period('2026-11-10T03:00:00+03:00', '2026-11-15T15:00:00+03:00'))).body,
    );

    expect(body.items.map((item) => item.number)).toEqual([task.A]);
  });

  it('за период без выполненных заданий — пустой отчёт с нулевым итогом', async () => {
    const response = await report(period('2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z'));

    expect(response.status).toBe(200);
    expect(completionReportSchema.parse(response.body)).toEqual({
      items: [],
      total: { count: 0, amountKopecks: 0 },
    });
  });

  describe('неверный период — 400 validation_error', () => {
    it('без начала и конца', async () => {
      const response = await report('');

      expect(response.status).toBe(400);
      const error = apiErrorSchema.parse(response.body);
      expect(error.code).toBe('validation_error');
      expect(error.details).toEqual({
        issues: [
          { path: ['from'], message: 'Укажите начало периода' },
          { path: ['to'], message: 'Укажите конец периода' },
        ],
      });
    });

    it('начало — не момент времени', async () => {
      const response = await report(`?from=2026-11-10&to=${encodeURIComponent(TO)}`);

      expect(response.status).toBe(400);
      expect(apiErrorSchema.parse(response.body).details).toEqual({
        issues: [{ path: ['from'], message: 'Начало периода — дата и время ISO 8601 с поясом' }],
      });
    });

    it('конец не позже начала', async () => {
      const response = await report(period(TO, FROM));

      expect(response.status).toBe(400);
      expect(apiErrorSchema.parse(response.body).details).toEqual({
        issues: [{ path: ['to'], message: 'Конец периода должен быть позже начала' }],
      });
    });
  });

  it('оператору отчёт инициатора недоступен — 403', async () => {
    const response = await report(period(FROM, TO), operator);

    expect(response.status).toBe(403);
  });
});
