import { z } from 'zod';
import { roleSchema } from './auth.js';
import { textPartSchema } from './initiator-tasks.js';
import {
  enumListParamSchema,
  listPageSchema,
  pageParamSchema,
  pageSizeParamSchema,
  periodParamsShape,
  withPeriodOrder,
} from './lists.js';
import { personSchema } from './operator-tasks.js';
import { isoDateTimeSchema, MAX_INTEGER_COLUMN } from './tasks.js';

/**
 * Журнал действий (ADR-0014): все значимые изменения по всем объектам — кто, когда, что и почему.
 * Оператор видит его отдельным экраном только для чтения.
 */

/**
 * Виды действий журнала с подписями по глоссарию, в порядке фильтра «Вид действия»: сначала
 * действия операторов, затем инициаторов, затем обмен с исполнителем.
 *
 * Новый вид действия — одна строка здесь, вместе с миграцией `ALTER TYPE audit_action ADD VALUE`.
 * Подпись появится в фильтре и в строке журнала; если строку забыть, сверка перечислений
 * `apps/api/src/db/same-enums.ts` не скомпилируется.
 */
export const AUDIT_ACTION_LABELS = {
  retry_now: 'Повторить сейчас',
  closed: 'Считать выполненным',
  resumed: 'Возобновить доставку',
  resolved: 'Отметить разобранным',
  reconciliation: 'Сверка',
  task_created: 'Создание задания',
  replaced: 'Замена исправленным заданием',
  attempt: 'Попытка',
  status_query: 'Запрос состояния',
  message: 'Сообщение исполнителя',
  receipt: 'Квитанция',
  result: 'Результат',
  rejection: 'Отказ',
} as const satisfies Record<string, string>;
export type AuditAction = keyof typeof AUDIT_ACTION_LABELS;
export const AUDIT_ACTIONS = Object.keys(AUDIT_ACTION_LABELS) as [AuditAction, ...AuditAction[]];

/** Объекты записей журнала: к чему относится действие. */
export const AUDIT_OBJECT_LABELS = {
  task: 'Задание',
  executor_message: 'Сообщение исполнителя',
  queue_record: 'Запись очереди',
  reconciliation_run: 'Запуск сверки',
} as const satisfies Record<string, string>;
export type AuditObject = keyof typeof AUDIT_OBJECT_LABELS;
export const AUDIT_OBJECTS = Object.keys(AUDIT_OBJECT_LABELS) as [AuditObject, ...AuditObject[]];

/** Авторы группой: «Система», все операторы, все инициаторы. */
export const AUDIT_ACTOR_GROUPS = ['system', 'operators', 'initiators'] as const;
export type AuditActorGroup = (typeof AUDIT_ACTOR_GROUPS)[number];

const ACTOR_MESSAGE = `Автор: ${AUDIT_ACTOR_GROUPS.join(', ')} или номер учётной записи`;

/** Фильтр по автору: группа или один пользователь по номеру учётной записи. */
export const auditActorParamSchema = z.union(
  [
    z.enum(AUDIT_ACTOR_GROUPS, { error: ACTOR_MESSAGE }),
    z.coerce
      .number({ error: ACTOR_MESSAGE })
      .int(ACTOR_MESSAGE)
      .min(1, ACTOR_MESSAGE)
      .max(MAX_INTEGER_COLUMN, ACTOR_MESSAGE),
  ],
  { error: ACTOR_MESSAGE },
);
export type AuditActorFilter = z.output<typeof auditActorParamSchema>;

/**
 * Параметры `GET /api/operator/audit`. Фильтры складываются через «и», новые записи первыми.
 *
 * - `actor` — `system`, `operators`, `initiators` или номер учётной записи.
 * - `kind` — один или несколько видов действия через запятую.
 * - `from`, `to` — период по времени записи: `from` включительно, `to` не включая.
 * - `page` с 1, `size` — 25, 50 или 100.
 */
export const auditListQuerySchema = withPeriodOrder(
  z.object({
    actor: auditActorParamSchema.optional(),
    kind: enumListParamSchema(
      AUDIT_ACTIONS,
      `Вид действия: один или несколько из ${AUDIT_ACTIONS.join(', ')}`,
    ),
    ...periodParamsShape,
    page: pageParamSchema,
    size: pageSizeParamSchema,
  }),
);
export type AuditListQuery = z.output<typeof auditListQuerySchema>;

/** Автор записи журнала: человек и его роль. */
export const auditActorSchema = personSchema.extend({ role: roleSchema });
export type AuditActor = z.infer<typeof auditActorSchema>;

/** Запись журнала действий. */
export const auditEntrySchema = z.object({
  id: z.string(),
  at: isoDateTimeSchema,
  /** Автор; `null` — Система. */
  actor: auditActorSchema.nullable(),
  kind: z.enum(AUDIT_ACTIONS),
  /** Суть; моменты времени — частями, как в карточке. */
  text: z.array(textPartSchema),
  /** Причина или комментарий. */
  reason: z.string().nullable(),
  object: z.enum(AUDIT_OBJECTS),
  /** Задание, к которому относится запись; у сообщения без задания — `null`. */
  taskNumber: z.number().int().nullable(),
  /** Версия карточки задания после действия. */
  taskVersion: z.number().int().nullable(),
  /** Сообщение исполнителя, если запись о нём. */
  messageId: z.string().nullable(),
  /** Запись очереди, если запись о её разборе. */
  queueRecordId: z.string().nullable(),
  /** Запуск сверки: запись о самом запуске или о сведениях, которые применила сверка. */
  reconciliationRunId: z.string().nullable(),
  /** Подробности как записаны: идентификатор попытки, исход, ответ исполнителя и т. п. */
  details: z.json().nullable(),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

/** Ответ `GET /api/operator/audit`: страница записей и их общее число по фильтрам. */
export const auditListSchema = listPageSchema(auditEntrySchema);
export type AuditList = z.infer<typeof auditListSchema>;

/** Ответ `GET /api/operator/audit/actors`: все пользователи для фильтра — операторы, затем инициаторы, по имени. */
export const auditActorListSchema = z.object({ items: z.array(auditActorSchema) });
export type AuditActorList = z.infer<typeof auditActorListSchema>;
