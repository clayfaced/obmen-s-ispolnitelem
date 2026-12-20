import { type Insertable, type Kysely, sql } from 'kysely';
import type { DB } from '../db/schema.generated.js';

/** Строк в одном запросе. */
const CHUNK_SIZE = 5_000;

/**
 * Вставляет много строк одной таблицы: каждая пачка — один `INSERT … SELECT FROM unnest(...)`,
 * где столбец — один параметр-массив. Идентификаторы задаёт вызывающий
 * (`OVERRIDING SYSTEM VALUE`): строки ссылаются друг на друга до вставки. Отсутствующее
 * в строке поле вставляется как `NULL`, вычисляемые столбцы не передаются.
 */
export async function insertRows<Table extends keyof DB>(
  db: Kysely<DB>,
  table: Table,
  rows: ReadonlyArray<Insertable<DB[Table]>>,
): Promise<void> {
  if (rows.length === 0) return;
  const types = await columnTypes(db, table);
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].map((name) => {
    const type = types.get(name);
    if (type === undefined) throw new Error(`В таблице ${table} нет столбца ${name}`);
    return { name, type };
  });
  const names = sql.join(columns.map((column) => sql.ref(column.name)));

  for (let start = 0; start < rows.length; start += CHUNK_SIZE) {
    const chunk = rows.slice(start, start + CHUNK_SIZE) as ReadonlyArray<Record<string, unknown>>;
    // Столбец — один параметр-массив: строк в запросе сколько угодно, параметров — по числу столбцов.
    const arrays = columns.map(
      (column) =>
        sql`${chunk.map((row) => arrayValue(row[column.name], column.type))}::${sql.raw(column.type)}[]`,
    );
    await sql`
      INSERT INTO ${sql.table(table)} (${names}) OVERRIDING SYSTEM VALUE
      SELECT * FROM unnest(${sql.join(arrays)})
    `.execute(db);
  }
}

/** Значение элемента массива: JSON — строкой, остальное драйвер pg переводит сам. */
function arrayValue(value: unknown, type: string): unknown {
  if (value === undefined || value === null) return null;
  return type === 'jsonb' || type === 'json' ? JSON.stringify(value) : value;
}

/** Типы столбцов таблицы так, как их пишут в SQL; вычисляемые столбцы не входят. */
async function columnTypes(db: Kysely<DB>, table: string): Promise<Map<string, string>> {
  const result = await sql<{ name: string; type: string }>`
    SELECT attname AS name, format_type(atttypid, atttypmod) AS type
    FROM pg_attribute
    WHERE attrelid = ${table}::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = ''
  `.execute(db);
  return new Map(result.rows.map((row) => [row.name, row.type]));
}

/** Сдвигает последовательность столбца идентичности за наибольшее значение в таблице. */
export async function syncIdentity(db: Kysely<DB>, table: keyof DB, column: string): Promise<void> {
  await sql`
    SELECT setval(
      pg_get_serial_sequence(${table}, ${column}),
      (SELECT max(${sql.ref(column)}) FROM ${sql.table(table)})
    )
    WHERE EXISTS (SELECT 1 FROM ${sql.table(table)})
  `.execute(db);
}

/**
 * Выполняет загрузку без внешних ключей этих таблиц и возвращает их в той же транзакции.
 * Так советует документация PostgreSQL («Populating a Database»): построчная проверка ключей
 * занимала большую часть заполнения, а проверка при возврате ключа идёт одним запросом по всей
 * таблице. Если ссылка нарушена, возврат ключа падает, и транзакция откатывается целиком.
 */
export async function withoutForeignKeys<T>(
  db: Kysely<DB>,
  tables: ReadonlyArray<keyof DB>,
  load: () => Promise<T>,
): Promise<T> {
  const keys = await sql<{ table: string; name: string; definition: string }>`
    SELECT conrelid::regclass::text AS table, conname AS name,
      pg_get_constraintdef(oid) AS definition
    FROM pg_constraint
    WHERE contype = 'f' AND conrelid = ANY(${tables.map((table) => table)}::regclass[])
    ORDER BY conrelid::regclass::text, conname
  `.execute(db);
  for (const key of keys.rows) {
    await sql`ALTER TABLE ${sql.table(key.table)} DROP CONSTRAINT ${sql.ref(key.name)}`.execute(db);
  }
  const result = await load();
  for (const key of keys.rows) {
    await sql`
      ALTER TABLE ${sql.table(key.table)} ADD CONSTRAINT ${sql.ref(key.name)} ${sql.raw(key.definition)}
    `.execute(db);
  }
  return result;
}
