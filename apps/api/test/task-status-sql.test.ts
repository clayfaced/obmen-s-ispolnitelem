import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, type Database } from '../src/db/database.js';
import { INFO_KINDS, statusOf, techStateOf, type StatusInputs } from '../src/rules/index.js';
import { DEMO_LOGINS } from './support/session.js';
import { startTestApi, type TestApi } from './support/test-api.js';

// Правило статуса записано дважды: в SQL вычисляемых столбцов и в ядре на TypeScript (ADR-0021).
// Проверка перебирает все сочетания трёх входов и сравнивает оба варианта.
const COMBINATIONS: StatusInputs[] = INFO_KINDS.flatMap((infoKind) =>
  [false, true].flatMap((closed) =>
    [false, true].map((formatStopped) => ({ infoKind, closed, formatStopped })),
  ),
);

describe('Правило статуса и технического состояния в SQL', () => {
  let api: TestApi;
  let db: Database;
  let taskNumber: number;

  beforeAll(async () => {
    api = await startTestApi();
    db = createDatabase(api.databaseUrl);
    const initiator = await db
      .selectFrom('users')
      .select('id')
      .where('login', '=', DEMO_LOGINS.initiator)
      .executeTakeFirstOrThrow();
    const recipient = await db
      .selectFrom('recipients')
      .select('id')
      .limit(1)
      .executeTakeFirstOrThrow();
    const task = await db
      .insertInto('tasks')
      .values({
        operation_key: randomUUID(),
        initiator_id: initiator.id,
        recipient_id: recipient.id,
        amount_kopecks: 100,
        purpose: 'Проверка правила статуса',
        submission_key: randomUUID(),
      })
      .returning('number')
      .executeTakeFirstOrThrow();
    taskNumber = task.number;
  });

  afterAll(async () => {
    await db.destroy();
    await api.close();
  });

  it(`совпадает с ядром на всех ${COMBINATIONS.length} сочетаниях входов`, async () => {
    const actual = [];
    for (const inputs of COMBINATIONS) {
      const row = await db
        .updateTable('tasks')
        .set({
          info_kind: inputs.infoKind,
          closed: inputs.closed,
          format_stopped: inputs.formatStopped,
        })
        .where('number', '=', taskNumber)
        .returning(['status', 'tech_state'])
        .executeTakeFirstOrThrow();
      actual.push({ inputs, status: row.status, techState: row.tech_state });
    }

    const expected = COMBINATIONS.map((inputs) => ({
      inputs,
      status: statusOf(inputs),
      techState: techStateOf(inputs),
    }));
    expect(actual).toEqual(expected);
  });

  it('статус и техническое состояние нельзя записать в обход правила', async () => {
    await expect(
      db.updateTable('tasks').set({ status: 'done' }).where('number', '=', taskNumber).execute(),
    ).rejects.toThrow(/can only be updated to DEFAULT/);
  });
});
