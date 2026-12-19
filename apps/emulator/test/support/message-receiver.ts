import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ReceivedMessage {
  headers: IncomingHttpHeaders;
  body: { operationKey: string; messageNumber: number; kind: string } & Record<string, unknown>;
  receivedAt: number;
}

export interface MessageReceiver {
  /** Адрес для настройки `APP_MESSAGES_URL`. */
  url: string;
  /** Все запросы, включая те, на которые приёмник ответил ошибкой. */
  received: ReceivedMessage[];
  /** Запросы по одной операции. */
  forOperation(operationKey: string): ReceivedMessage[];
  /**
   * Задаёт код ответа по сообщению и порядковому номеру его доставки (с 1): сколько раз пришло
   * сообщение с этим ключом операции и этим номером. По умолчанию — 204.
   */
  respondWith(status: (message: ReceivedMessage['body'], nth: number) => number): void;
  close(): Promise<void>;
}

/** Тестовый приёмник сообщений эмулятора на месте приложения. */
export async function startMessageReceiver(): Promise<MessageReceiver> {
  const received: ReceivedMessage[] = [];
  let status = (_message: ReceivedMessage['body'], _nth: number) => 204;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as ReceivedMessage['body'];
      received.push({ headers: request.headers, body, receivedAt: Date.now() });
      const nth = received.filter(
        (m) =>
          m.body.operationKey === body.operationKey && m.body.messageNumber === body.messageNumber,
      ).length;
      response.statusCode = status(body, nth);
      response.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/api/executor/messages`,
    received,
    forOperation: (key) => received.filter((m) => m.body.operationKey === key),
    respondWith: (fn) => {
      status = fn;
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  };
}
