import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/** Сгенерированные типы БД хранятся в репозитории (ADR-0024). */
export const SCHEMA_FILE = fileURLToPath(new URL('../src/db/schema.generated.ts', import.meta.url));

const CODEGEN_BIN = createRequire(import.meta.url).resolve('kysely-codegen/dist/cli/bin.js');

/**
 * Запускает kysely-codegen по БД после миграций. В режиме `write` перезаписывает
 * `schema.generated.ts`, в режиме `verify` только сверяет его с БД.
 */
export function runKyselyCodegen(databaseUrl: string, mode: 'write' | 'verify') {
  const result = spawnSync(
    process.execPath,
    [
      CODEGEN_BIN,
      '--dialect=postgres',
      `--url=${databaseUrl}`,
      `--out-file=${SCHEMA_FILE}`,
      // Служебные таблицы Migrator к схеме приложения не относятся.
      '--exclude-pattern=kysely_migration*',
      '--log-level=warn',
      ...(mode === 'verify' ? ['--verify'] : []),
    ],
    { encoding: 'utf8' },
  );
  return { ok: result.status === 0, output: `${result.stdout}${result.stderr}` };
}
