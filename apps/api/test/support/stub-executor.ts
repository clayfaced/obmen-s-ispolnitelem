import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Запрос, который получила заглушка исполнителя. */
export interface StubRequest {
  kind: 'attempt' | 'status_query';
  operationKey: string;
  /** Порядковый номер запроса этого вида по этому ключу, с 1. */
  n: number;
  body: unknown;
  at: Date;
}

/**
 * Ответ заглушки: код и тело (строка уходит как есть, объект — JSON) или «нет ответа».
 * `until` — ответ уходит, когда проверка откроет ворота: так обмен остаётся «в пути», пока
 * проверка делает своё, сколько бы это ни заняло на медленной машине.
 */
export type StubReply = { status: number; body?: unknown; until?: Promise<unknown> } | 'hang';

export type StubHandler = (request: StubRequest) => StubReply;

/** Запрос списка операций за период (контракт, часть 4). */
export interface StubListRequest {
  query: URLSearchParams;
  at: Date;
}

export type StubListHandler = (request: StubListRequest) => StubReply;

/**
 * Заглушка исполнителя для проверок уровня 2: отвечает на попытку, запрос состояния и список
 * операций так, как задала проверка, — в том числе ответами, которых настоящий эмулятор не даёт. По умолчанию
 * отвечает на попытку квитанцией, на запрос состояния — «принята». Настоящий эмулятор — на стенде
 * уровня 3.
 */
export interface StubExecutor {
  url: string;
  requests: StubRequest[];
  /** Как отвечать по этому ключу операции. */
  respond(operationKey: string, handler: StubHandler): void;
  /**
   * Как отвечать по ключам без своего ответа; `null` — как по умолчанию. Для задания, которое
   * фоновый процесс берёт сразу: попытка может прийти раньше, чем проверка узнает ключ операции.
   */
  respondToNew(handler: StubHandler | null): void;
  /** Как отвечать на список операций; по умолчанию — пустой список. */
  respondToList(handler: StubListHandler): void;
  /** Запросы списка операций по порядку. */
  listRequests: StubListRequest[];
  /** Запросы по ключу операции, по видам. */
  received(operationKey: string, kind?: StubRequest['kind']): StubRequest[];
  close(): Promise<void>;
}

/** Состояние операции по контракту. */
export function operationState(
  operationKey: string,
  state: 'accepted' | 'executed' | 'rejected',
  overrides: Record<string, unknown> = {},
) {
  return {
    operationKey,
    state,
    lastMessageNumber: state === 'executed' ? 2 : 1,
    registeredAt: new Date().toISOString(),
    result:
      state === 'executed'
        ? { paymentDocumentNumber: 'ПП-000123', executedAt: new Date().toISOString() }
        : null,
    rejection:
      state === 'rejected'
        ? { code: 'recipient_blocked', message: 'Получатель заблокирован' }
        : null,
    ...overrides,
  };
}

/** Квитанция: операция принята; `until` — исполнитель отвечает, когда проверка откроет ворота. */
export const receipt = (operationKey: string, until?: Promise<unknown>): StubReply => ({
  status: 200,
  body: { outcome: 'receipt', operation: operationState(operationKey, 'accepted') },
  until,
});

/**
 * Ответ на попытку задаёт проверка, на запрос состояния — «принята». После квитанции фоновый
 * процесс сам спрашивает состояние, и на медленной машине это случается раньше, чем проверка
 * прочтёт итог: запрос не должен получать ответ, предназначенный попытке.
 */
export function onAttempt(reply: (request: StubRequest) => StubReply): StubHandler {
  return (request) =>
    request.kind === 'attempt'
      ? reply(request)
      : { status: 200, body: operationState(request.operationKey, 'accepted') };
}

/** Ответ по умолчанию: попытка принята, запрос состояния — «принята». */
const byDefault = onAttempt((request) => receipt(request.operationKey));

export async function startStubExecutor(): Promise<StubExecutor> {
  const requests: StubRequest[] = [];
  const listRequests: StubListRequest[] = [];
  let listHandler: StubListHandler = () => ({ status: 200, body: { items: [], nextCursor: null } });
  const handlers = new Map<string, StubHandler>();
  let fallback: StubHandler | null = null;
  const hanging = new Set<ServerResponse>();

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (raw += chunk));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://stub');
      const handle = (reply: StubReply) => {
        if (reply === 'hang') {
          hanging.add(res);
          return;
        }
        const send = () => {
          const body =
            reply.body === undefined
              ? ''
              : typeof reply.body === 'string'
                ? reply.body
                : JSON.stringify(reply.body);
          res.writeHead(reply.status, { 'Content-Type': 'application/json' }).end(body);
        };
        if (reply.until === undefined) send();
        else void reply.until.then(send);
      };
      if (req.method === 'GET' && url.pathname === '/v1/operations') {
        const listRequest = { query: url.searchParams, at: new Date() };
        listRequests.push(listRequest);
        handle(listHandler(listRequest));
        return;
      }
      const match = /^\/v1\/operations\/([^/]+)(\/attempts)?$/.exec(req.url ?? '');
      if (match === null) {
        res.writeHead(404).end();
        return;
      }
      const operationKey = match[1] ?? '';
      const kind = match[2] === undefined ? 'status_query' : 'attempt';
      const n = requests.filter((r) => r.operationKey === operationKey && r.kind === kind).length;
      const request: StubRequest = {
        kind,
        operationKey,
        n: n + 1,
        body: raw === '' ? null : (JSON.parse(raw) as unknown),
        at: new Date(),
      };
      requests.push(request);

      const handler = handlers.get(operationKey) ?? fallback ?? byDefault;
      handle(handler(request));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    listRequests,
    respondToList: (handler) => {
      listHandler = handler;
    },
    respond: (operationKey, handler) => handlers.set(operationKey, handler),
    respondToNew: (handler) => {
      fallback = handler;
    },
    received: (operationKey, kind) =>
      requests.filter((r) => r.operationKey === operationKey && (!kind || r.kind === kind)),
    close: async () => {
      for (const res of hanging) res.destroy();
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
