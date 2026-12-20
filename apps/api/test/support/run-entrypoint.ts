import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PROCESS_START_MS } from './wait.js';

const API_PACKAGE_DIR = fileURLToPath(new URL('../..', import.meta.url));

/** Запись JSON-лога pino. */
export interface LogRecord {
  level: string;
  msg: string;
  service: string;
  [field: string]: unknown;
}

export interface EntrypointExit {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  logs: LogRecord[];
  stderr: string;
}

export interface RunningEntrypoint {
  /** Записи лога, полученные к этому моменту. */
  logs(): LogRecord[];
  /** Ждёт запись лога, которая подходит под условие; срок по умолчанию — {@link PROCESS_START_MS}. */
  waitForLog(match: (record: LogRecord) => boolean, timeoutMs?: number): Promise<LogRecord>;
  /** Отправляет процессу сигнал. На Windows любой сигнал завершает процесс сразу. */
  kill(signal?: NodeJS.Signals): void;
  /** Завершение процесса со всеми записями лога. */
  exited: Promise<EntrypointExit>;
}

/**
 * Запускает точку входа пакета (`src/main.ts`, `src/worker.ts`, `src/migrate.ts`) отдельным
 * процессом ОС из исходников через `@swc-node/register`. Окружение процесса — только `env` и `PATH`.
 */
export function startEntrypoint(
  entrypoint: string,
  env: Record<string, string>,
): RunningEntrypoint {
  const child = spawn(
    process.execPath,
    [
      '--disable-warning=DEP0205',
      '--conditions=@obmen/source',
      '--import',
      '@swc-node/register/esm-register',
      entrypoint,
    ],
    { cwd: API_PACKAGE_DIR, env: { PATH: process.env.PATH ?? '', ...env } },
  );

  const logs: LogRecord[] = [];
  const listeners = new Set<(record: LogRecord) => void>();
  let buffer = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines.filter((l) => l.trim() !== '')) {
      const record = JSON.parse(line) as LogRecord;
      logs.push(record);
      listeners.forEach((listener) => listener(record));
    }
  });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));

  const exited = new Promise<EntrypointExit>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (exitCode, signal) => resolve({ exitCode, signal, logs, stderr }));
  });

  return {
    logs: () => [...logs],
    exited,
    kill: (signal = 'SIGTERM') => child.kill(signal),
    waitForLog: (match, timeoutMs = PROCESS_START_MS) =>
      new Promise((resolve, reject) => {
        const found = logs.find(match);
        if (found) return resolve(found);
        const timer = setTimeout(() => {
          listeners.delete(listener);
          reject(new Error(`Нет записи лога за ${timeoutMs} мс. stderr: ${stderr}`));
        }, timeoutMs);
        const listener = (record: LogRecord) => {
          if (!match(record)) return;
          clearTimeout(timer);
          listeners.delete(listener);
          resolve(record);
        };
        listeners.add(listener);
      }),
  };
}
