import type { Recipient } from '@obmen/contracts';

/** Получатель из строки запроса с полями `recipient_id`, `recipient_code`, `recipient_name`. */
export function recipientOf(row: {
  recipient_id: number;
  recipient_code: string;
  recipient_name: string;
}): Recipient {
  return { id: row.recipient_id, code: row.recipient_code, name: row.recipient_name };
}
