import { z } from 'zod';
import {
  listPageSchema,
  pageParamSchema,
  pageSizeParamSchema,
  requiredMomentSchema,
  withPeriodOrder,
} from './lists.js';
import { personSchema, resolutionSchema, TECH_STATES } from './operator-tasks.js';
import { isoDateTimeSchema, taskStatusSchema } from './tasks.js';

/**
 * Сверка (ADR-0009, ADR-0016): оператор запускает её за период, приложение сравнивает свои
 * задания с операциями исполнителя по ключу операции. Сведения, которые не противоречат нашим,
 * применяются сами с отметкой «получено сверкой», остальные несовпадения — расхождения.
 */

/** Категории сверки в порядке итогов запуска. */
export const RECONCILIATION_CATEGORIES = [
  'match',
  'applied',
  'done_mismatch',
  'rejected_executed',
  'rejected_accepted',
  'receipt_missing',
  'unknown_operation',
  'executed_twice',
  'already_resolved',
] as const;
export type ReconciliationCategory = (typeof RECONCILIATION_CATEGORIES)[number];

/** Названия категорий; те же, что отдаёт API в `categoryLabel`. */
export const RECONCILIATION_CATEGORY_LABELS: Record<ReconciliationCategory, string> = {
  match: 'Совпадает',
  applied: 'Применено автоматически',
  done_mismatch: '«Выполнено» не подтверждается',
  rejected_executed: '«Отклонено», а исполнитель исполнил',
  rejected_accepted: '«Отклонено», а исполнитель принял',
  receipt_missing: 'Квитанция есть, операции нет',
  unknown_operation: 'Операции нет у нас',
  executed_twice: 'Исполнено больше одного раза',
  already_resolved: 'Уже разобрано',
};

const CRITICAL = ['rejected_executed', 'executed_twice'] as const;
/** Критические категории — те же, что у ядра правил API. */
export type CriticalMismatchCategory = (typeof CRITICAL)[number];
/** Критические категории: возможна двойная выплата. */
export const CRITICAL_MISMATCH_CATEGORIES: readonly ReconciliationCategory[] = CRITICAL;
/**
 * Категории с предупреждением о двойной выплате, но не критические: выплаты ещё не было, а
 * исполнитель может её провести (ADR-0009). Интерфейс отмечает их, но не как критические.
 */
export const WARNING_MISMATCH_CATEGORIES: readonly ReconciliationCategory[] = ['rejected_accepted'];

/** Категории несовпадений: всё, кроме «совпадает». */
export type MismatchCategory = Exclude<ReconciliationCategory, 'match'>;
export const MISMATCH_CATEGORIES = RECONCILIATION_CATEGORIES.filter(
  (category): category is MismatchCategory => category !== 'match',
) as [MismatchCategory, ...MismatchCategory[]];

/**
 * Состояние запуска. «Прерван» не хранится: так показывается запуск, который «идёт» дольше
 * {@link RECONCILIATION_INTERRUPTED_AFTER_MINUTES} минут, — его процесс остановился.
 */
export const RECONCILIATION_STATES = ['running', 'completed', 'failed', 'interrupted'] as const;
export type ReconciliationState = (typeof RECONCILIATION_STATES)[number];

export const RECONCILIATION_STATE_LABELS: Record<ReconciliationState, string> = {
  running: 'Идёт',
  completed: 'Завершена',
  failed: 'Не завершена',
  interrupted: 'Прервана',
};

/** Через сколько минут запуск в состоянии «идёт» показывается прерванным. */
export const RECONCILIATION_INTERRUPTED_AFTER_MINUTES = 10;

/**
 * Тело `POST /api/operator/reconciliations`: период создания заданий, `from` включительно, `to`
 * не включая. Календарные дни в моменты переводит интерфейс — только он знает пояс браузера.
 */
export const startReconciliationRequestSchema = withPeriodOrder(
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
export type StartReconciliationRequest = z.input<typeof startReconciliationRequestSchema>;

/** Итог платежа: номер платёжного документа и время исполнения. */
const resultSchema = z.object({ paymentDocument: z.string(), executedAt: isoDateTimeSchema });
/** Отказ: код и текст причины. */
const rejectionSchema = z.object({ code: z.string(), text: z.string() });

/** Задание, каким сверка его увидела до применения сведений. */
export const reconciledTaskSnapshotSchema = z.object({
  status: taskStatusSchema,
  statusLabel: z.string(),
  techState: z.enum(TECH_STATES),
  techStateLabel: z.string(),
  receiptAt: isoDateTimeSchema.nullable(),
  result: resultSchema.nullable(),
  rejection: rejectionSchema.nullable(),
});
export type ReconciledTaskSnapshot = z.infer<typeof reconciledTaskSnapshotSchema>;

/** Состояния операции у исполнителя. */
export const EXECUTOR_OPERATION_STATES = ['accepted', 'executed', 'rejected'] as const;
export const EXECUTOR_OPERATION_STATE_LABELS: Record<
  (typeof EXECUTOR_OPERATION_STATES)[number],
  string
> = {
  accepted: 'принята',
  executed: 'исполнена',
  rejected: 'отклонена',
};

/** Операция исполнителя, как её прислал список за период. */
export const executorOperationSnapshotSchema = z.object({
  state: z.enum(EXECUTOR_OPERATION_STATES),
  stateLabel: z.string(),
  registeredAt: isoDateTimeSchema,
  lastMessageNumber: z.number().int(),
  /**
   * Сколько раз исполнитель исполнил операцию; `null` — операция найдена запросом состояния
   * по ключу (её нет в списке за период), а он счётчика не сообщает.
   */
  executionCount: z.number().int().nullable(),
  result: resultSchema.nullable(),
  rejection: rejectionSchema.nullable(),
});
export type ExecutorOperationSnapshot = z.infer<typeof executorOperationSnapshotSchema>;

/** Несовпадение запуска: применённые сведения или расхождение. */
export const reconciliationMismatchSchema = z.object({
  id: z.string(),
  category: z.enum(MISMATCH_CATEGORIES),
  categoryLabel: z.string(),
  /** Критическое расхождение: возможна двойная выплата. */
  critical: z.boolean(),
  operationKey: z.uuid(),
  /** Задание; `null` — операции нет у нас. */
  taskNumber: z.number().int().nullable(),
  /** Суть одной строкой, с риска. */
  summary: z.string(),
  description: z.string(),
  /** Наше задание до сверки; `null` — операции нет у нас. */
  ours: reconciledTaskSnapshotSchema.nullable(),
  /** Операция у исполнителя; `null` — у исполнителя её нет. */
  theirs: executorOperationSnapshotSchema.nullable(),
  /**
   * Запись очереди расхождения и её разбор: кто, когда, с каким комментарием отметил её
   * разобранной (`resolution: null` — ещё в очереди). У «уже разобрано» — та запись, которую
   * разобрали раньше. У применённых сведений и несовпадений до появления записей — `null`.
   */
  record: z.object({ id: z.string(), resolution: resolutionSchema.nullable() }).nullable(),
  /**
   * Версия карточки задания сейчас: разбор со страницы запуска отправляет её, и он отвергается,
   * если задание изменилось с тех пор, как оператор его увидел (ADR-0013). Без задания — `null`.
   */
  taskVersion: z.number().int().nullable(),
});
export type ReconciliationMismatch = z.infer<typeof reconciliationMismatchSchema>;

/**
 * Запуск сверки: `POST /api/operator/reconciliations` (`201`) и
 * `GET /api/operator/reconciliations/{id}`. Итоги — число заданий и операций по каждой
 * категории; у незавершённого запуска их нет.
 */
export const reconciliationRunSchema = z.object({
  id: z.string(),
  startedBy: personSchema,
  startedAt: isoDateTimeSchema,
  finishedAt: isoDateTimeSchema.nullable(),
  from: isoDateTimeSchema,
  to: isoDateTimeSchema,
  state: z.enum(RECONCILIATION_STATES),
  stateLabel: z.string(),
  /** Почему запуск не завершён; у остальных — `null`. */
  error: z.string().nullable(),
  /** Сколько наших заданий за период сверено. */
  taskCount: z.number().int().nullable(),
  /** Сколько операций прислал исполнитель за период, расширенный на срок попытки. */
  operationCount: z.number().int().nullable(),
  totals: z.record(z.enum(RECONCILIATION_CATEGORIES), z.number().int()).nullable(),
  /** Несовпадения: критические первыми, затем по категориям. */
  mismatches: z.array(reconciliationMismatchSchema),
});
export type ReconciliationRun = z.infer<typeof reconciliationRunSchema>;

/** Параметры `GET /api/operator/reconciliations`: страница с 1 и размер — 25, 50 или 100. */
export const reconciliationRunListQuerySchema = z.object({
  page: pageParamSchema,
  size: pageSizeParamSchema,
});
export type ReconciliationRunListQuery = z.output<typeof reconciliationRunListQuerySchema>;

/**
 * Запуск в истории сверки (ADR-0014): кто, когда, за какой период, итоги — и сколько найденных
 * им расхождений ещё не разобрано.
 */
export const reconciliationRunSummarySchema = reconciliationRunSchema
  .omit({ mismatches: true })
  .extend({
    /** Расхождения запуска, которые он поставил в очередь или застал в ней. */
    discrepancies: z.number().int(),
    /** Из них ещё не разобраны. */
    unresolved: z.number().int(),
  });
export type ReconciliationRunSummary = z.infer<typeof reconciliationRunSummarySchema>;

/** Ответ `GET /api/operator/reconciliations`: запуски, новые первыми, и их общее число. */
export const reconciliationRunListSchema = listPageSchema(reconciliationRunSummarySchema);
export type ReconciliationRunList = z.infer<typeof reconciliationRunListSchema>;
