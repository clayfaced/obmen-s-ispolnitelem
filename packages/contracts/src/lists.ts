import { z } from 'zod';
import { isoDateTimeSchema } from './tasks.js';

/**
 * Общие части списков с серверной пагинацией, сортировкой и фильтрами (ADR-0026). Параметры
 * приходят строками адреса: `?page=2&size=50&sort=-updatedAt&status=done,rejected`.
 */

/** Сколько строк на странице можно запросить. */
export const PAGE_SIZES = [25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 25;

/**
 * Идентификатор строки в адресе (`…/queue-records/:id`, `…/unparsed-messages/:id`,
 * `…/reconciliations/:id`): `bigint` PostgreSQL строкой, без ведущих нулей. Одно правило для
 * сервера и интерфейса.
 */
export const rowIdParamSchema = z
  .string({ error: 'Идентификатор — целое число от 1' })
  .regex(/^[1-9]\d{0,17}$/, 'Идентификатор — целое число от 1');

/** Номер страницы, с 1. */
export const pageParamSchema = z.coerce
  .number({ error: 'Номер страницы — целое число от 1' })
  .int('Номер страницы — целое число от 1')
  .min(1, 'Номер страницы — целое число от 1')
  .max(1_000_000, 'Номер страницы слишком большой')
  .default(1);

/** Строк на странице: 25, 50 или 100. */
export const pageSizeParamSchema = z.coerce
  .number({ error: 'Строк на странице: 25, 50 или 100' })
  .pipe(z.literal(PAGE_SIZES, { error: 'Строк на странице: 25, 50 или 100' }))
  .default(DEFAULT_PAGE_SIZE);

/** Сортировка в адресе: `поле` — по возрастанию, `-поле` — по убыванию. */
export type SortParam<Field extends string> = Field | `-${Field}`;

/** Параметр `sort` из перечня полей; без параметра — `fallback`. */
export function sortParamSchema<const Field extends string>(
  fields: readonly [Field, ...Field[]],
  fallback: NoInfer<SortParam<Field>>,
) {
  const values = fields.flatMap((field): SortParam<Field>[] => [field, `-${field}`]);
  const allowed = new Set<string>(values);
  return z
    .custom<SortParam<Field>>((value) => typeof value === 'string' && allowed.has(value), {
      error: `Сортировка: одно из ${values.join(', ')}`,
    })
    .default(fallback);
}

/** Поле и направление из параметра `sort`. */
export function parseSort<Field extends string>(
  sort: SortParam<Field>,
): { field: Field; desc: boolean } {
  return sort.startsWith('-')
    ? { field: sort.slice(1) as Field, desc: true }
    : { field: sort as Field, desc: false };
}

/** Параметр `sort` из поля и направления. */
export function formatSort<Field extends string>(field: Field, desc: boolean): SortParam<Field> {
  return desc ? `-${field}` : field;
}

/**
 * Несколько значений перечня через запятую (`status=done,rejected`) или повтором параметра.
 * Повторы убираются; пустой список — фильтра нет.
 */
export function enumListParamSchema<const Value extends string>(
  values: readonly [Value, ...Value[]],
  message: string,
) {
  const allowed = new Set<string>(values);
  return z
    .union([z.string(), z.array(z.string())], { error: message })
    .transform((raw, ctx) => {
      const parts = (Array.isArray(raw) ? raw : [raw])
        .flatMap((part) => part.split(','))
        .map((part) => part.trim())
        .filter((part) => part !== '');
      // Ошибка относится к параметру целиком: номер части после разбиения ничего не скажет.
      if (parts.some((part) => !allowed.has(part))) {
        ctx.addIssue({ code: 'custom', message });
        return z.NEVER;
      }
      return [...new Set(parts as Value[])];
    })
    .optional();
}

/** Строка поиска: пробелы по краям обрезаются, пустая строка — поиска нет. */
export const searchParamSchema = z
  .string({ error: 'Строка поиска — текст' })
  .trim()
  .max(100, 'Строка поиска не длиннее 100 символов')
  .transform((text) => (text === '' ? undefined : text))
  .optional();

/** Признак в адресе: `true` или `false` (также `1`/`0`); без параметра — `false`. */
export const flagParamSchema = z.stringbool({ error: 'Признак — true или false' }).default(false);

/**
 * Период: моменты с поясом, `from` включительно, `to` не включая. Календарные дни в моменты
 * переводит интерфейс: только он знает пояс браузера.
 */
export const periodParamsShape = {
  from: isoDateTimeSchema.optional(),
  to: isoDateTimeSchema.optional(),
};

/** Обязательный конец периода: момент с поясом; свой текст, если его нет и если он не разобран. */
export function requiredMomentSchema(missing: string, invalid: string) {
  return z.iso.datetime({
    offset: true,
    error: (issue) => (issue.input === undefined ? missing : invalid),
  });
}

/** Схема параметров с периодом и проверкой, что конец периода позже начала. */
export function withPeriodOrder<Schema extends z.ZodType<{ from?: string; to?: string }>>(
  schema: Schema,
): Schema {
  return schema.refine(
    ({ from, to }) => from === undefined || to === undefined || Date.parse(from) < Date.parse(to),
    { message: 'Конец периода должен быть позже начала', path: ['to'] },
  );
}

/** Страница списка: строки, общее число строк по фильтрам, номер и размер страницы. */
export function listPageSchema<Item extends z.ZodType>(item: Item) {
  return z.object({
    items: z.array(item),
    total: z.number().int(),
    page: z.number().int(),
    size: z.literal(PAGE_SIZES),
  });
}
