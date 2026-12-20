import { sql } from 'kysely';
import { DEMO_ACCOUNTS } from '../auth/demo-accounts.js';
import type { Database } from '../db/database.js';
import type { Settings } from '../settings/settings.js';
import { insertRows, syncIdentity, withoutForeignKeys } from './bulk-insert.js';
import { generateDemoData } from './demo-data.js';
import type { FirstIds } from './demo-rows.js';
import { EmulatorConsole } from './emulator-console.js';

/** Сколько `migrate` ждёт готовности эмулятора. */
const EMULATOR_READY_TIMEOUT_MS = 60_000;

/** Таблицы демо-данных в порядке вставки: сначала те, на которые ссылаются. */
const TABLES = [
  'tasks',
  'attempts',
  'status_queries',
  'executor_messages',
  'reconciliation_runs',
  'executor_info',
  'queue_records',
  'reconciliation_mismatches',
  'audit_log',
] as const;

/**
 * Таблицы, статистику которых планировщик получает сразу после заполнения: демо-данные и
 * справочники, заполненные миграциями, — иначе до autovacuum он не знает, сколько в них строк.
 */
const ANALYZED_TABLES = [...TABLES, 'users', 'recipients'] as const;

export type DemoSeedResult =
  | { seeded: false; reason: 'production_profile' | 'tasks_exist' }
  | {
      seeded: true;
      tasks: number;
      operations: number;
      byStatus: Record<string, number>;
      durationMs: number;
      generateMs: number;
      insertMs: number;
      importMs: number;
    };

/**
 * Заполняет демо-данные (ADR-0019), если заданий ещё нет: 5000 заданий с историями и запуски
 * сверки в БД приложения, согласованные с ними операции в эмуляторе через его API импорта и сбои
 * пульта для заданий в «Долго не доставляется». Только в демо-профиле: в рабочем исполнитель —
 * настоящая система, импортировать в неё нечего.
 *
 * Всё идёт одной транзакцией: если импорт в эмулятор не удался, заданий тоже нет, и следующий
 * запуск заполнит всё заново (импорт идемпотентен по ключу операции).
 */
export async function seedDemoData(
  db: Database,
  settings: Settings,
  now: () => Date = () => new Date(),
): Promise<DemoSeedResult> {
  if (settings.profile !== 'demo') return { seeded: false, reason: 'production_profile' };
  if (await hasTasks(db)) return { seeded: false, reason: 'tasks_exist' };

  const started = performance.now();
  const emulator = new EmulatorConsole(settings.executor.url);
  await emulator.waitUntilReady(EMULATOR_READY_TIMEOUT_MS);
  const rules = await emulator.rules();

  const result = await db.transaction().execute(async (trx) => {
    // Два `migrate` одновременно не заполнят данные дважды: второй дождётся первого.
    await sql`LOCK TABLE tasks IN SHARE ROW EXCLUSIVE MODE`.execute(trx);
    if (await hasTasks(trx)) return null;

    const users = await trx.selectFrom('users').select(['id', 'login']).execute();
    const userId = (login: string) => {
      const user = users.find((candidate) => candidate.login === login);
      if (user === undefined) throw new Error(`Нет демо-учётной записи ${login}`);
      return { id: user.id };
    };
    const generateStarted = performance.now();
    const rows = generateDemoData({
      now: now(),
      thresholds: settings.thresholds,
      executorTimeoutMs: settings.executor.timeoutMs,
      initiators: DEMO_ACCOUNTS.filter((a) => a.role === 'initiator').map((a) => userId(a.login)),
      operators: DEMO_ACCOUNTS.filter((a) => a.role === 'operator').map((a) => userId(a.login)),
      recipients: await trx
        .selectFrom('recipients')
        .select(['id', 'code', 'name'])
        .orderBy('id')
        .execute(),
      executor: rules,
      firstIds: await firstIds(trx),
    });
    const generateMs = performance.now() - generateStarted;

    const insertStarted = performance.now();
    await withoutForeignKeys(trx, TABLES, async () => {
      await insertRows(trx, 'tasks', rows.tasks);
      await insertRows(trx, 'attempts', rows.attempts);
      await insertRows(trx, 'status_queries', rows.statusQueries);
      await insertRows(trx, 'executor_messages', rows.executorMessages);
      await insertRows(trx, 'reconciliation_runs', rows.reconciliationRuns);
      await insertRows(trx, 'executor_info', rows.executorInfo);
      await insertRows(trx, 'queue_records', rows.queueRecords);
      await insertRows(trx, 'reconciliation_mismatches', rows.reconciliationMismatches);
      await insertRows(trx, 'audit_log', rows.auditLog);
    });
    await syncIdentity(trx, 'tasks', 'number');
    for (const table of [
      'status_queries',
      'executor_messages',
      'reconciliation_runs',
      'executor_info',
      'queue_records',
      'reconciliation_mismatches',
      'audit_log',
    ] as const) {
      await syncIdentity(trx, table, 'id');
    }
    const insertMs = performance.now() - insertStarted;

    const importStarted = performance.now();
    await emulator.importOperations(rows.operations);
    // Сбой хранится в БД эмулятора и переживает его перезапуск; повторное включение — замена.
    for (const operationKey of rows.unavailableKeys) {
      await emulator.enableFault({ kind: 'unavailable', operationKey });
    }
    const importMs = performance.now() - importStarted;

    const statuses = await trx
      .selectFrom('tasks')
      .select(['status', (eb) => eb.fn.countAll<string>().as('count')])
      .groupBy('status')
      .execute();
    return {
      tasks: rows.tasks.length,
      operations: rows.operations.length,
      byStatus: Object.fromEntries(statuses.map((row) => [row.status, Number(row.count)])),
      generateMs,
      insertMs,
      importMs,
    };
  });
  if (result === null) return { seeded: false, reason: 'tasks_exist' };

  // Статистика для планировщика сразу, не дожидаясь autovacuum: на этих данных идёт нагрузка.
  await sql`ANALYZE ${sql.join(ANALYZED_TABLES.map((table) => sql.table(table)))}`.execute(db);
  return {
    seeded: true,
    ...result,
    generateMs: Math.round(result.generateMs),
    insertMs: Math.round(result.insertMs),
    importMs: Math.round(result.importMs),
    durationMs: Math.round(performance.now() - started),
  };
}

async function hasTasks(db: Database): Promise<boolean> {
  const row = await db
    .selectFrom('tasks')
    .select(sql<number>`1`.as('one'))
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

/** Идентификаторы продолжают то, что уже есть: например, сообщения, пришедшие до заполнения. */
async function firstIds(db: Database): Promise<FirstIds> {
  const next = async (table: (typeof TABLES)[number], column: string) => {
    const row = await sql<{ max: string | null }>`
      SELECT max(${sql.ref(column)})::text AS max FROM ${sql.table(table)}
    `.execute(db);
    return Number(row.rows[0]?.max ?? 0) + 1;
  };
  return {
    task: await next('tasks', 'number'),
    statusQuery: await next('status_queries', 'id'),
    message: await next('executor_messages', 'id'),
    info: await next('executor_info', 'id'),
    queueRecord: await next('queue_records', 'id'),
    audit: await next('audit_log', 'id'),
    reconciliationRun: await next('reconciliation_runs', 'id'),
    reconciliationMismatch: await next('reconciliation_mismatches', 'id'),
  };
}
