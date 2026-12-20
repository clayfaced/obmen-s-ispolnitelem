import { type TextPart as ContractTextPart, textPartSchema } from '@obmen/contracts';
import { z } from 'zod';
import type { Json } from '../db/schema.generated.js';
import type { TextPart } from '../rules/index.js';

/** Части текста для ответа API и для журнала: момент времени — строкой ISO 8601. */
export function serializeText(parts: readonly TextPart[]): ContractTextPart[] {
  return parts.map((part) => {
    if (typeof part === 'string') return part;
    return 'at' in part ? { at: part.at.toISOString() } : { since: part.since.toISOString() };
  });
}

/**
 * Подробности записи журнала для строки хронологии с моментами времени: `{ text: [...] }`.
 * Суть (`summary`) у такой записи — без времени: в журнале нельзя печатать время в поясе сервера.
 * Строка без моментов хранится только в `summary`.
 */
export function timelineDetails(parts: readonly TextPart[]): Json | null {
  return parts.some((part) => typeof part !== 'string') ? { text: serializeText(parts) } : null;
}

const detailsSchema = z.object({ text: z.array(textPartSchema) });

/** Строка хронологии из записи журнала: части из подробностей, иначе суть одной строкой. */
export function timelineText(summary: string, details: Json | null): ContractTextPart[] {
  const parsed = detailsSchema.safeParse(details);
  return parsed.success ? parsed.data.text : [summary];
}
