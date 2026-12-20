import type { CompletionReportRow } from '@obmen/contracts';
import { format } from 'date-fns';
import { formatDay } from '@/shared/lib/period';
import type { ReportPeriod } from './report-search';

/**
 * CSV для Excel с русскими региональными настройками: разделитель `;`, UTF-8 с BOM (без него
 * Excel читает кириллицу как ANSI), строки через CRLF. Сумма — число с запятой без пробелов
 * между разрядами и без знака ₽, время — в поясе браузера: Excel распознаёт оба как значения,
 * а не как текст.
 */
const SEPARATOR = ';';
const LINE_END = '\r\n';
const BOM = '\uFEFF';

const HEADER = [
  'Номер',
  'Получатель',
  'Сумма',
  'Номер платёжного документа',
  'Время исполнения',
] as const;

/** Отчёт о выполнении в CSV: строки отчёта в том же порядке, без строки итога. */
export function completionReportCsv(rows: readonly CompletionReportRow[]): string {
  const lines = [
    HEADER,
    ...rows.map((row) => [
      String(row.number),
      textCell(row.recipient.name),
      amountCell(row.amountKopecks),
      textCell(row.paymentDocument),
      format(new Date(row.executedAt), 'dd.MM.yyyy HH:mm:ss'),
    ]),
  ];
  return BOM + lines.map((cells) => cells.map(quoted).join(SEPARATOR) + LINE_END).join('');
}

/** Имя файла: «Отчёт о выполнении 2026-12-01 – 2026-12-19.csv». */
export function completionReportFileName({ from, to }: ReportPeriod): string {
  const days =
    formatDay(from) === formatDay(to) ? formatDay(from) : `${formatDay(from)} – ${formatDay(to)}`;
  return `Отчёт о выполнении ${days}.csv`;
}

/** Сохраняет CSV файлом: браузер скачивает его, как ссылку с `download`. */
export function downloadCsv(csv: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  // Ссылка на файл нужна браузеру только на время начала загрузки.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** Копейки в число с запятой: 123456 → «1234,56». Без деления дробей — ровно до копейки. */
function amountCell(kopecks: number): string {
  return `${Math.trunc(kopecks / 100)},${String(kopecks % 100).padStart(2, '0')}`;
}

/**
 * Текст, который Excel не примет за формулу (CSV injection, OWASP). Номер документа приходит
 * от исполнителя, и значение вроде «=HYPERLINK(…)» сработало бы при открытии файла: апостроф
 * в начале делает такое значение текстом.
 */
function textCell(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** Значение в кавычках, если в нём разделитель, кавычка или перевод строки (RFC 4180). */
function quoted(cell: string): string {
  return /[;"\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}
