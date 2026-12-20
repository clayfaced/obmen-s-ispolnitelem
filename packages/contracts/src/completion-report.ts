import { z } from 'zod';
import { requiredMomentSchema, withPeriodOrder } from './lists.js';
import { recipientSchema } from './recipients.js';
import { isoDateTimeSchema } from './tasks.js';

/**
 * Параметры `GET /api/initiator/report`: период по времени исполнения, `from` включительно,
 * `to` не включая. Оба конца обязательны: отчёт всегда за период. Календарные дни в моменты
 * переводит интерфейс — только он знает пояс браузера.
 */
export const completionReportQuerySchema = withPeriodOrder(
  z.object({
    from: requiredMomentSchema(
      'Укажите начало периода',
      'Начало периода — дата и время ISO 8601 с поясом',
    ),
    to: requiredMomentSchema(
      'Укажите конец периода',
      'Конец периода — дата и время ISO 8601 с поясом',
    ),
  }),
);
export type CompletionReportQuery = z.output<typeof completionReportQuerySchema>;

/** Строка отчёта о выполнении: задание «Выполнено» и его результат. */
export const completionReportRowSchema = z.object({
  number: z.number().int(),
  recipient: recipientSchema,
  amountKopecks: z.number().int(),
  paymentDocument: z.string(),
  executedAt: isoDateTimeSchema,
});
export type CompletionReportRow = z.infer<typeof completionReportRowSchema>;

/**
 * Ответ `GET /api/initiator/report`: свои задания «Выполнено», у которых время исполнения
 * попадает в период (ADR-0004), по времени исполнения, и итог по ним. Строки отдаются все,
 * без страниц: из этого же ответа интерфейс собирает CSV.
 */
export const completionReportSchema = z.object({
  items: z.array(completionReportRowSchema),
  total: z.object({
    count: z.number().int(),
    amountKopecks: z.number().int(),
  }),
});
export type CompletionReport = z.infer<typeof completionReportSchema>;
