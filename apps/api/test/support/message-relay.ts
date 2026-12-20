import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * Посредник между эмулятором и входящими сообщениями приложения — участок сети, на котором
 * сообщения исполнителя по выбранным ключам операции задерживаются. Задержанное сообщение
 * получает `503`, и эмулятор повторяет отправку с растущей паузой (доставка «хотя бы раз»),
 * пока посредник не начнёт его пропускать. Остальное пересылается как есть.
 */
export interface MessageRelay {
  /** Адрес для `APP_MESSAGES_URL` эмулятора. */
  url: string;
  /** Куда пересылать — адрес входящих сообщений приложения. Пока его нет, всё получает `503`. */
  forwardTo(url: string): void;
  /** Задерживать сообщения по ключу операции. */
  hold(operationKey: string): void;
  /** Снова пропускать сообщения по ключу операции, в том числе повторные отправки задержанных. */
  release(operationKey: string): void;
  close(): Promise<void>;
}

export async function startMessageRelay(): Promise<MessageRelay> {
  let target: string | null = null;
  const held = new Set<string>();

  const relay = async (req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    if (target === null || held.has(operationKeyOf(body))) {
      res.writeHead(503).end();
      return;
    }
    const headers: Record<string, string> = {};
    for (const name of ['authorization', 'content-type']) {
      const value = req.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }
    const response = await fetch(target, { method: 'POST', headers, body });
    res.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
  };

  const server = createServer((req, res) => {
    relay(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}/api/executor/messages`,
    forwardTo: (url) => {
      target = url;
    },
    hold: (operationKey) => {
      held.add(operationKey);
    },
    release: (operationKey) => {
      held.delete(operationKey);
    },
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Ключ операции из тела сообщения; у неразбираемого тела ключа нет. */
function operationKeyOf(body: Buffer): string {
  try {
    const message = JSON.parse(body.toString('utf8')) as { operationKey?: unknown };
    return typeof message.operationKey === 'string' ? message.operationKey : '';
  } catch {
    return '';
  }
}
