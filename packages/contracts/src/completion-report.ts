import { z } from 'zod';
import { withPeriodOrder } from './lists.js';
import { recipientSchema } from './recipients.js';
import { isoDateTimeSchema } from './tasks.js';

/** Конец периода отчёта: момент с поясом; без него отчёта нет. */
function periodEndSchema(missing: string, invalid: string) {
  return z.iso.datetime({
    offset: true,
    error: (issue) => (issue.input === undefined ? missing : invalid),
  });
}

/**
 * Параметры `GET /api/initiator/report`: период по времени исполнения, `from` включительно,
 * `to` не включая. Оба конца обязательны: отчёт всегда за период. Календарные дни в моменты
 * переводит интерфейс — только он знает пояс браузера.
 */
export const completionReportQuerySchema = withPeriodOrder(
  z.object({
    from: periodEndSchema(
      'Укажите начало периода',
      'Начало периода — дата и время ISO 8601 с поясом',
    ),
    to: periodEndSchema('Укажите конец периода', 'Конец периода — дата и время ISO 8601 с поясом'),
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
