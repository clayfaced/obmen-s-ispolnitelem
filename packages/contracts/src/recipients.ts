import { z } from 'zod';

/** Получатель из справочника (ADR-0015). Код уходит исполнителю, название видят люди. */
export const recipientSchema = z.object({
  id: z.number().int(),
  code: z.string(),
  name: z.string(),
});
export type Recipient = z.infer<typeof recipientSchema>;

/** Параметры `GET /api/recipients?q`: поиск по названию; без `q` — весь справочник. */
export const recipientSearchQuerySchema = z.object({
  q: z.string().trim().max(100, 'Строка поиска не длиннее 100 символов').optional(),
});
export type RecipientSearchQuery = z.infer<typeof recipientSearchQuerySchema>;

/** Ответ `GET /api/recipients`: получатели по названию. */
export const recipientListSchema = z.object({
  items: z.array(recipientSchema),
});
export type RecipientList = z.infer<typeof recipientListSchema>;
