import { z } from 'zod';

// Тексты ошибок разбора — на русском: они уходят приложению в ответе `format_error`.
z.config(z.locales.ru());

export const OperationKey = z.uuid();

/** Тело попытки (контракт, часть 1). Суммы — целые копейки, время — ISO 8601 с поясом. */
export const AttemptRequest = z.object({
  attemptId: z.uuid(),
  attemptNumber: z.int().min(1),
  expiresAt: z.iso.datetime({ offset: true }),
  payout: z.object({
    recipient: z.object({
      code: z.string().trim().min(1).max(100),
      name: z.string().trim().min(1).max(500),
    }),
    amountKopecks: z.int().min(1),
    purpose: z.string().trim().min(1).max(210),
  }),
});
export type AttemptRequest = z.infer<typeof AttemptRequest>;

/** Кратко, что не так в запросе: путь поля и текст ошибки. */
export function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.join('.');
      return path === '' ? issue.message : `${path}: ${issue.message}`;
    })
    .join('; ');
}
