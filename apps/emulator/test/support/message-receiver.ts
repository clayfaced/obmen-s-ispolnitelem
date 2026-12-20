import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface ReceivedMessage {
  headers: IncomingHttpHeaders;
  body: { operationKey: string; messageNumber: number; kind: string } & Record<string, unknown>;
  receivedAt: number;
}

/** Тело, которое не разбирается как JSON: так приходит испорченное сообщение. */
export interface GarbledMessage {
  text: string;
  receivedAt: number;
}

export interface MessageReceiver {
  /** Адрес для настройки `APP_MESSAGES_URL`. */
  url: string;
  /** Все разобранные запросы, включая те, на которые приёмник ответил ошибкой. */
  received: ReceivedMessage[];
  /** Запросы по одной операции. */
  forOperation(operationKey: string): ReceivedMessage[];
  /** Неразобранные тела, в тексте которых есть ключ операции. Приёмник отвечает на них 204. */
  garbledFor(operationKey: string): GarbledMessage[];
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
  const garbled: GarbledMessage[] = [];
  let status = (_message: ReceivedMessage['body'], _nth: number) => 204;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body: ReceivedMessage['body'];
      try {
        body = JSON.parse(text) as ReceivedMessage['body'];
      } catch {
        // Приложение сохраняет неразобранное сообщение и отвечает 2xx (ADR-0018).
        garbled.push({ text, receivedAt: Date.now() });
        response.statusCode = 204;
        response.end();
        return;
      }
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
    garbledFor: (key) => garbled.filter((m) => m.text.includes(key)),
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
