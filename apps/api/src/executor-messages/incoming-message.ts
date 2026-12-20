import { executorMessageSchema, infoFromMessage } from '../exchange/executor-contract.js';
import type { ExecutorInfo } from '../rules/index.js';

/** Что приложение поняло из тела сообщения исполнителя. */
export type IncomingMessage =
  | {
      parsed: true;
      /** Ключ операции в нижнем регистре, как его хранит БД. */
      operationKey: string;
      info: ExecutorInfo;
      /** Сообщение как JSON: исходный вид для сведений исполнителя. */
      json: unknown;
    }
  | {
      parsed: false;
      /** Ключ операции, если его удалось найти в тексте. */
      operationKey: string | null;
    };

/**
 * Сколько байт тела сообщения приложение читает и хранит. Сообщение по контракту меньше 1 КиБ.
 * Тело больше предела не разбирается и хранится усечённым с пометкой, а исполнитель всё равно
 * получает `204`: на ошибку он повторял бы такое сообщение бесконечно (ADR-0018).
 */
export const MAX_MESSAGE_BYTES = 64 * 1024;

/** Тело сообщения, прочитанное не дальше предела. */
export interface MessageBody {
  /** Первые {@link MAX_MESSAGE_BYTES} байт тела как текст UTF-8. */
  text: string;
  /** Сколько байт пришло всего. */
  size: number;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const KEY_FIELD = new RegExp(`"operationKey"\\s*:\\s*"(${UUID})"`, 'i');
const ANY_UUID = new RegExp(UUID, 'i');

/**
 * Разбирает тело сообщения по контракту (ADR-0018). Тело больше предела, не JSON или не по
 * форме контракта — неразобранное; ключ операции ищется в тексте: сначала поле `operationKey`,
 * затем любой UUID.
 */
export function readIncomingMessage({ text: body, size }: MessageBody): IncomingMessage {
  const json = size > MAX_MESSAGE_BYTES ? undefined : parseJson(body);
  const message = executorMessageSchema.safeParse(json);
  if (message.success) {
    return {
      parsed: true,
      operationKey: message.data.operationKey.toLowerCase(),
      info: infoFromMessage(message.data),
      json,
    };
  }
  const key = KEY_FIELD.exec(body)?.[1] ?? ANY_UUID.exec(body)?.[0];
  return { parsed: false, operationKey: key?.toLowerCase() ?? null };
}

/** Тело так, как его хранит приложение: усечённое — с пометкой, сколько пришло. */
export function storedBody({ text, size }: MessageBody): string {
  return size > MAX_MESSAGE_BYTES
    ? `${text}\n… [обрезано: пришло ${size} байт, сохранены первые ${MAX_MESSAGE_BYTES}]`
    : text;
}

/**
 * JSON или `undefined`. Символ NUL PostgreSQL не хранит ни в `text`, ни в `jsonb`: сообщение
 * с ним не разбирается, иначе сохранение падало бы и исполнитель повторял бы его бесконечно.
 */
function parseJson(body: string): unknown {
  if (body.includes('\0') || /\\u0000/i.test(body)) return undefined;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined;
  }
}
