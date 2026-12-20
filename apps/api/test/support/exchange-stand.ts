import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { createServer, type AddressInfo } from 'node:net';
import { type RunningEmulator, startEmulator } from '@obmen/emulator/testing';
import {
  type AuditEntry,
  auditListSchema,
  type CreateTaskRequest,
  type InitiatorTaskCard,
  initiatorTaskCardSchema,
  type OperatorTaskCard,
  operatorTaskCardSchema,
  recipientListSchema,
  type ReconciliationRun,
  reconciliationRunSchema,
  type StartReconciliationRequest,
} from '@obmen/contracts';
import type { Response } from 'supertest';
import { createDatabase, type Database } from '../../src/db/database.js';
import {
  type EmulatorConsole,
  emulatorConsole,
  type EmulatorOperation,
} from './emulator-console.js';
import { http } from './http.js';
import { type RunningEntrypoint, startEntrypoint } from './run-entrypoint.js';
import { DEMO_LOGINS, signIn } from './session.js';
import { startTestApi, type TestApi } from './test-api.js';
import { createTestDatabase, type TestDatabase } from './test-database.js';
import { PROCESS_START_MS } from './wait.js';

const EXECUTOR_TOKEN = 'test-executor-token';

/**
 * Пороги стенда в секундах: короткие, чтобы обмен шёл за секунды, без подмены часов.
 * Каждое значение переопределяется в `env` стенда.
 */
export const STAND_THRESHOLDS = {
  RETRY_PAUSE_MIN_SECONDS: '1',
  RETRY_PAUSE_MAX_SECONDS: '2',
  FIRST_STATUS_QUERY_AFTER_SECONDS: '1',
  STATUS_QUERY_INTERVAL_MAX_SECONDS: '2',
  SLOW_DELIVERY_AFTER_SECONDS: '60',
  NO_RESULT_AFTER_SECONDS: '120',
  ATTEMPT_TTL_SECONDS: '60',
  ATTEMPT_TTL_MARGIN_SECONDS: '5',
  WORKER_POLL_INTERVAL_MS: '200',
} as const;

export interface ExchangeStandOptions {
  /** Переменные приложения (API и фоновых процессов) поверх {@link STAND_THRESHOLDS}. */
  env?: Record<string, string>;
  /** Переменные эмулятора: задержка исполнения, лимит, заблокированные получатели. */
  emulatorEnv?: Record<string, string>;
  /** Сколько фоновых процессов запустить сразу; по умолчанию два, как в compose. */
  workers?: number;
  /** Запустить эмулятор сразу (по умолчанию) или позже через `startEmulator()`. */
  emulatorRunning?: boolean;
  /**
   * Исполнитель по этому адресу вместо эмулятора — заглушка для проверок уровня 2 с ответами,
   * которых эмулятор не даёт. Эмулятор тогда не запускается.
   */
  executorUrl?: string;
}

/**
 * Стенд проверок уровня 3 (ADR-0022): API приложения и настоящий эмулятор в процессе проверки,
 * фоновые процессы — отдельными процессами ОС, чтобы их можно было убить посреди доставки.
 * У приложения и эмулятора свои БД в общем контейнере PostgreSQL 18.
 */
export interface ExchangeStand {
  api: TestApi;
  /**
   * БД приложения — только для того, чего API не отдаёт (например, разобранные сообщения без
   * задания), с причиной в комментарии. Итог обмена проверки читают из карточек, журнал
   * действий — из {@link audit}.
   */
  db: Database;
  /** Адрес исполнителя — `EXECUTOR_URL` приложения. Порт эмулятора занят заранее, даже если он не запущен. */
  executorUrl: string;
  /**
   * Адрес входящих сообщений приложения — `APP_MESSAGES_URL` эмулятора, если он не задан
   * в `emulatorEnv`: например, когда сообщения идут через посредника.
   */
  messagesUrl: string;
  /** Запущенные фоновые процессы: `kill()` убивает процесс, `waitForLog()` ждёт запись лога. */
  workers: RunningEntrypoint[];
  /** Окружение фоновых процессов: тем же можно запустить ещё один. */
  workerEnv: Record<string, string>;
  /** Запускает ещё один фоновый процесс; `env` — переменные поверх {@link workerEnv}. */
  startWorker(env?: Record<string, string>): Promise<RunningEntrypoint>;
  startEmulator(): Promise<void>;
  stopEmulator(): Promise<void>;
  /** Пульт эмулятора стенда: сбои, операции, импорт. */
  emulatorConsole: EmulatorConsole;
  /** Операция на пульте эмулятора; `null` — эмулятор её не получал. */
  emulatorOperation(operationKey: string): Promise<EmulatorOperation | null>;
  /** Cookie сессии демо-инициатора. */
  initiator: string;
  /** Cookie сессии демо-оператора. */
  operator: string;
  /** Создаёт задание от демо-инициатора: у каждого задания свой получатель или сумма. */
  createTask(overrides?: Partial<CreateTaskRequest>): Promise<InitiatorTaskCard>;
  card(number: number): Promise<InitiatorTaskCard>;
  /** Карточка оператора: техническое состояние, расписание и журнал обмена. */
  operatorCard(number: number): Promise<OperatorTaskCard>;
  /**
   * Действие оператора над заданием через свой маршрут (`retry-now`, `consider-done`…) с версией
   * карточки как сейчас. Ответ — как есть: код проверяет вызывающий.
   */
  operatorAction(number: number, route: string, body?: object): Promise<Response>;
  /**
   * Журнал действий `GET /api/operator/audit` по параметрам запроса, все страницы: новые первыми,
   * как отдаёт API.
   */
  audit(params?: Record<string, string>): Promise<AuditEntry[]>;
  /** Сверка за период от демо-оператора: ждёт `201` и отдаёт запуск. */
  reconcile(period: StartReconciliationRequest): Promise<ReconciliationRun>;
  /** Ключ операции задания: инициатор его не видит, проверке он нужен для пульта эмулятора. */
  operationKey(number: number): Promise<string>;
  /** Сообщение исполнителя так, как его шлёт исполнитель: JSON с его токеном. Ждёт `204`. */
  sendMessage(message: object): Promise<void>;
  close(): Promise<void>;
}

export async function startExchangeStand(
  options: ExchangeStandOptions = {},
): Promise<ExchangeStand> {
  const env = { ...STAND_THRESHOLDS, ...options.env };
  const emulatorPort = options.executorUrl === undefined ? await freePort() : 0;
  const executorUrl = options.executorUrl ?? `http://127.0.0.1:${emulatorPort}`;

  // Эмулятор в том же процессе пишет в лог через общий Logger NestJS — лог API: только ошибки.
  const api = await startTestApi({
    env: { LOG_LEVEL: 'error', ...env, EXECUTOR_URL: executorUrl },
  });
  const resources: Array<() => Promise<void>> = [() => api.close()];
  try {
    const db = createDatabase(api.databaseUrl);
    resources.push(() => db.destroy());
    const server = (await api.app.listen(0, '127.0.0.1')) as Server;
    const apiUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const messagesUrl = `${apiUrl}/api/executor/messages`;

    let emulatorDb: TestDatabase | null = null;
    const emulatorEnv = {
      EXECUTOR_TOKEN,
      APP_MESSAGES_URL: messagesUrl,
      EXECUTION_DELAY_SECONDS: '0',
      ...options.emulatorEnv,
    };
    let emulator: RunningEmulator | null = null;
    const stopEmulator = async () => {
      await emulator?.close();
      emulator = null;
    };
    resources.push(async () => {
      await stopEmulator();
      await emulatorDb?.drop();
    });
    const startEmulatorNow = async () => {
      if (options.executorUrl !== undefined) throw new Error('На стенде заглушка вместо эмулятора');
      emulatorDb ??= await createTestDatabase();
      emulator ??= await startEmulator(
        { DATABASE_URL: emulatorDb.url, ...emulatorEnv },
        emulatorPort,
      );
    };
    if (options.executorUrl === undefined && (options.emulatorRunning ?? true)) {
      await startEmulatorNow();
    }

    const workerEnv: Record<string, string> = {
      APP_PROFILE: 'demo',
      LOG_LEVEL: 'info',
      DATABASE_URL: api.databaseUrl,
      EXECUTOR_URL: executorUrl,
      EXECUTOR_TOKEN,
      ...env,
    };
    const workers: RunningEntrypoint[] = [];
    resources.push(async () => {
      for (const worker of workers) worker.kill('SIGKILL');
      await Promise.all(workers.map((worker) => worker.exited));
    });
    const startWorker = async (own: Record<string, string> = {}) => {
      const worker = startEntrypoint('src/worker.ts', { ...workerEnv, ...own });
      workers.push(worker);
      await worker.waitForLog(
        (record) => record.msg === 'Фоновый процесс запущен',
        PROCESS_START_MS,
      );
      return worker;
    };
    await Promise.all(Array.from({ length: options.workers ?? 2 }, () => startWorker()));

    const initiator = await signIn(api.app, DEMO_LOGINS.initiator);
    const operator = await signIn(api.app, DEMO_LOGINS.operator);
    const operatorCard = async (number: number) => {
      const response = await http(api.app)
        .get(`/api/operator/tasks/${number}`)
        .set('Cookie', operator);
      return operatorTaskCardSchema.parse(response.body);
    };
    const list = await http(api.app).get('/api/recipients').set('Cookie', initiator);
    const recipients = recipientListSchema.parse(list.body).items.map((item) => item.id);
    let created = 0;

    return {
      api,
      db,
      executorUrl,
      messagesUrl,
      workers,
      workerEnv,
      startWorker,
      startEmulator: startEmulatorNow,
      stopEmulator,
      emulatorConsole: emulatorConsole(executorUrl),
      emulatorOperation: (operationKey) => emulatorConsole(executorUrl).operation(operationKey),
      initiator,
      operator,
      async createTask(overrides = {}) {
        const n = created++;
        const body: CreateTaskRequest = {
          submissionKey: randomUUID(),
          recipientId: recipients[n % recipients.length] ?? 0,
          // Тот же получатель повторяется только с другой суммой: похожих заданий нет.
          amountKopecks: 1_000_00 + n,
          purpose: `Оплата по договору № ${n + 1}`,
          ...overrides,
        };
        const response = await http(api.app)
          .post('/api/initiator/tasks')
          .set('Cookie', initiator)
          .send(body);
        if (response.status !== 201) {
          throw new Error(
            `Задание не создано: ${response.status} ${JSON.stringify(response.body)}`,
          );
        }
        return initiatorTaskCardSchema.parse(response.body);
      },
      async card(number) {
        const response = await http(api.app)
          .get(`/api/initiator/tasks/${number}`)
          .set('Cookie', initiator);
        return initiatorTaskCardSchema.parse(response.body);
      },
      operatorCard,
      async operatorAction(number, route, body = {}) {
        const { version } = await operatorCard(number);
        return http(api.app)
          .post(`/api/operator/tasks/${number}/${route}`)
          .set('Cookie', operator)
          .send({ version, ...body });
      },
      async audit(params = {}) {
        const items: AuditEntry[] = [];
        for (let page = 1; ; page++) {
          const query = new URLSearchParams({ ...params, size: '100', page: String(page) });
          const response = await http(api.app)
            .get(`/api/operator/audit?${query.toString()}`)
            .set('Cookie', operator);
          const result = auditListSchema.parse(response.body);
          items.push(...result.items);
          if (items.length >= result.total || result.items.length === 0) return items;
        }
      },
      async reconcile(period) {
        const response = await http(api.app)
          .post('/api/operator/reconciliations')
          .set('Cookie', operator)
          .send(period);
        if (response.status !== 201) {
          throw new Error(
            `Сверка не запущена: ${response.status} ${JSON.stringify(response.body)}`,
          );
        }
        return reconciliationRunSchema.parse(response.body);
      },
      async operationKey(number) {
        return (await operatorCard(number)).operationKey;
      },
      async sendMessage(message) {
        const response = await http(api.app)
          .post('/api/executor/messages')
          .set('Authorization', `Bearer ${EXECUTOR_TOKEN}`)
          .set('Content-Type', 'application/json')
          .send(JSON.stringify(message));
        if (response.status !== 204) {
          throw new Error(
            `Сообщение не принято: ${response.status} ${JSON.stringify(response.body)}`,
          );
        }
      },
      async close() {
        for (const release of resources.reverse()) await release();
      },
    };
  } catch (error) {
    for (const release of resources.reverse()) await release().catch(() => undefined);
    throw error;
  }
}

/** Свободный порт: эмулятору нужен адрес до старта, приложению — адрес эмулятора. */
export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}
