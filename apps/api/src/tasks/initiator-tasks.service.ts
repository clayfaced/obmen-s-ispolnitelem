import { randomUUIDv7 } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  type AlreadyReplacedDetails,
  type createTaskRequestSchema,
  type InitiatorFact,
  type InitiatorTaskCard,
  SIMILAR_TASK_WINDOW_MINUTES,
  type SimilarTaskDetails,
  type SubmissionKeyReusedDetails,
  TIMELINE_KINDS,
  type TimelineKind,
  type ValidationErrorDetails,
} from '@obmen/contracts';
import { type Kysely, sql } from 'kysely';
import type { z } from 'zod';
import { appendAudit } from '../audit/audit-log.js';
import { replacedSummary } from '../audit/exchange-texts.js';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { AuditAction, DB } from '../db/schema.generated.js';
import { ApiError } from '../http/api-error.js';
import { recipientOf } from '../recipients/recipient-row.js';
import {
  createTask,
  type InitiatorFact as RuleFact,
  initiatorView,
  STATUS_LABELS,
} from '../rules/index.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';
import { TASK_RULES_COLUMNS, taskRulesFromRow, taskRulesToRow } from '../task-store/task-row.js';
import { outcomeOf } from './task-outcome.js';
import { serializeText, timelineText } from '../audit/timeline-text.js';

export type CreateTaskCommand = z.output<typeof createTaskRequestSchema>;

/** Итог создания: новое задание или уже созданное по тому же ключу отправки. */
export interface CreateTaskResult {
  created: boolean;
  card: InitiatorTaskCard;
}

/** Виды записей журнала, из которых строится хронология инициатора. */
const TIMELINE_ACTIONS: readonly AuditAction[] = TIMELINE_KINDS;

const SIMILAR_WINDOW_MS = SIMILAR_TASK_WINDOW_MINUTES * 60_000;

/** Пространство транзакционных блокировок создания заданий: вторая часть ключа — инициатор. */
const TASK_CREATION_LOCK_SPACE = 5;

/** Содержание задания: то, что уходит исполнителю и не меняется после создания (ADR-0015). */
interface TaskContent {
  recipient_id: number;
  amount_kopecks: string;
  purpose: string;
}

/**
 * Задания инициатора: создание (ADR-0003, ADR-0020) и карточка (ADR-0004). Каждый запрос
 * содержит условие по инициатору: чужое задание для него не существует.
 */
@Injectable()
export class InitiatorTasksService {
  private readonly logger = new Logger('Задания');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
  ) {}

  /**
   * Создаёт задание. Задание, срок его первого действия («сейчас») и запись журнала пишутся
   * одной транзакцией (ADR-0020): после фиксации фоновый процесс сразу видит задание.
   *
   * - Тот же ключ отправки с тем же содержанием — уже созданное задание, `created: false`.
   * - Тот же ключ с другим содержанием — `409 submission_key_reused`.
   * - Похожее задание за 10 минут без отметки «Это отдельное задание» — `409 similar_task_exists`.
   * - Исправленное задание (`replacesNumber`, ADR-0011) заменяет только своё «Отклонено» без
   *   замены. Заменённое задание получает запись журнала, его версия не меняется: замена
   *   не меняет того, на чём оператор основывает решение.
   *
   * Создания одного инициатора идут по очереди: транзакция начинается с блокировки по инициатору.
   * Без неё запрос, не нашедший задание по ключу, мог бы увидеть на проверке похожих уже
   * зафиксированное задание с тем же ключом и ответить `409` вместо `200`, а одновременные
   * отправки с разными ключами — создать два одинаковых задания.
   */
  async create(
    initiatorId: number,
    command: CreateTaskCommand,
    now = new Date(),
  ): Promise<CreateTaskResult> {
    const outcome = await this.db.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(${TASK_CREATION_LOCK_SPACE}, ${initiatorId})`.execute(
        trx,
      );
      const existing = await findBySubmissionKey(trx, initiatorId, command.submissionKey);
      if (existing !== undefined) return sameContentOrThrow(existing, command);

      await requireRecipient(trx, command.recipientId);
      const replaced =
        command.replacesNumber === null
          ? null
          : await replaceableTask(trx, initiatorId, command.replacesNumber);
      if (!command.separateTask) {
        await refuseIfSimilar(trx, initiatorId, command, now);
      }

      const operationKey = randomUUIDv7();
      const inserted = await trx
        .insertInto('tasks')
        .values({
          operation_key: operationKey,
          initiator_id: initiatorId,
          recipient_id: command.recipientId,
          amount_kopecks: command.amountKopecks,
          purpose: command.purpose,
          submission_key: command.submissionKey,
          separate_task: command.separateTask,
          replaces_number: command.replacesNumber,
          created_at: now,
          updated_at: now,
          ...taskRulesToRow(createTask(now)),
        })
        // Страховка на случай вставки в обход этой блокировки: второе задание по ключу не появится.
        .onConflict((oc) => oc.columns(['initiator_id', 'submission_key']).doNothing())
        .returning(['number', 'version'])
        .executeTakeFirst();
      if (inserted === undefined) {
        const winner = await findBySubmissionKey(trx, initiatorId, command.submissionKey);
        if (winner === undefined) throw new Error('Задание с ключом отправки не найдено');
        return sameContentOrThrow(winner, command);
      }

      await appendAudit(trx, {
        at: now,
        actorId: initiatorId,
        action: 'task_created',
        object: 'task',
        taskNumber: inserted.number,
        taskVersion: inserted.version,
        summary: 'Задание создано',
      });
      if (replaced !== null) {
        await appendAudit(trx, {
          at: now,
          actorId: initiatorId,
          action: 'replaced',
          object: 'task',
          taskNumber: replaced.number,
          taskVersion: replaced.version,
          summary: replacedSummary(inserted.number),
        });
      }
      return { created: true as const, number: inserted.number, operationKey };
    });

    if (outcome.created) {
      this.logger.log(
        {
          taskNumber: outcome.number,
          operationKey: outcome.operationKey,
          replacesNumber: command.replacesNumber,
        },
        'Задание создано',
      );
    }
    return { created: outcome.created, card: await this.card(initiatorId, outcome.number, now) };
  }

  /** Карточка своего задания; чужое и несуществующее — `404`. */
  async card(initiatorId: number, number: number, now = new Date()): Promise<InitiatorTaskCard> {
    // Один снимок: статус и хронология согласованы. Отдельные запросы на разных подключениях
    // видели бы задание «Выполнено» без строки о выплате, если решение фиксируется между ними.
    const [row, replacedBy, timeline] = await this.db
      .transaction()
      .setIsolationLevel('repeatable read')
      .setAccessMode('read only')
      .execute(
        async (trx) =>
          [
            await trx
              .selectFrom('tasks')
              .innerJoin('recipients', 'recipients.id', 'tasks.recipient_id')
              .leftJoin('users as closer', 'closer.id', 'tasks.closed_by')
              .select([
                'tasks.number',
                'tasks.created_at',
                'tasks.updated_at',
                'tasks.amount_kopecks',
                'tasks.purpose',
                'tasks.replaces_number',
                'recipients.id as recipient_id',
                'recipients.code as recipient_code',
                'recipients.name as recipient_name',
                'closer.display_name as closer_name',
                ...TASK_RULES_COLUMNS.map((column) => `tasks.${column}` as const),
              ])
              .where('tasks.number', '=', number)
              .where('tasks.initiator_id', '=', initiatorId)
              .executeTakeFirst(),
            await trx
              .selectFrom('tasks')
              .select('number')
              .where('replaces_number', '=', number)
              .where('initiator_id', '=', initiatorId)
              .executeTakeFirst(),
            await trx
              .selectFrom('audit_log')
              .select(['at', 'action', 'summary', 'details'])
              .where('task_number', '=', number)
              .where('action', 'in', TIMELINE_ACTIONS)
              .orderBy('at')
              .orderBy('id')
              .execute(),
          ] as const,
      );
    if (row === undefined) throw ApiError.notFound('Задание не найдено');

    const rules = taskRulesFromRow(row);
    const closedBy = row.closer_name ?? null;
    const view = initiatorView(rules, {
      now,
      thresholds: this.settings.thresholds,
      replacedByNumber: replacedBy?.number ?? null,
      closedByName: closedBy,
    });
    const outcome = outcomeOf(rules);

    return {
      number: row.number,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      recipient: recipientOf(row),
      amountKopecks: Number(row.amount_kopecks),
      purpose: row.purpose,
      status: view.status,
      statusLabel: view.statusLabel,
      actionRequired: view.actionRequired,
      actionLine: view.actionLine,
      text: serializeText(view.text),
      statusHint: view.statusHint,
      warning: view.warning && { ...view.warning, facts: view.warning.facts.map(serializeFact) },
      facts: view.facts.map(serializeFact),
      result: outcome.result,
      rejection: outcome.rejection,
      closure: outcome.closure && { ...outcome.closure, closedBy },
      replacesNumber: row.replaces_number,
      replacedByNumber: replacedBy?.number ?? null,
      timeline: timeline.map((entry) => ({
        at: entry.at.toISOString(),
        kind: timelineKind(entry.action),
        text: timelineText(entry.summary, entry.details),
      })),
    };
  }
}

/** Факт для ответа API: момент — строкой ISO 8601. */
function serializeFact(fact: RuleFact): InitiatorFact {
  return 'dateTime' in fact
    ? { term: fact.term, dateTime: fact.dateTime.toISOString() }
    : { term: fact.term, text: fact.text };
}

function timelineKind(action: AuditAction): TimelineKind {
  const kind = TIMELINE_KINDS.find((candidate) => candidate === action);
  if (kind === undefined) throw new Error(`Вид ${action} не входит в хронологию инициатора`);
  return kind;
}

function findBySubmissionKey(db: Kysely<DB>, initiatorId: number, submissionKey: string) {
  return db
    .selectFrom('tasks')
    .select([
      'number',
      'created_at',
      'recipient_id',
      'amount_kopecks',
      'purpose',
      'replaces_number',
    ])
    .where('initiator_id', '=', initiatorId)
    .where('submission_key', '=', submissionKey)
    .executeTakeFirst();
}

/** Повторная отправка формы: то же содержание — то же задание, другое — `409`. */
function sameContentOrThrow(
  existing: TaskContent & { number: number; created_at: Date; replaces_number: number | null },
  command: CreateTaskCommand,
): { created: false; number: number } {
  const same =
    existing.recipient_id === command.recipientId &&
    Number(existing.amount_kopecks) === command.amountKopecks &&
    existing.purpose === command.purpose &&
    existing.replaces_number === command.replacesNumber;
  if (!same) {
    const details: SubmissionKeyReusedDetails = {
      task: { number: existing.number, createdAt: existing.created_at.toISOString() },
    };
    throw new ApiError(
      409,
      'submission_key_reused',
      `По этой форме уже создано задание № ${existing.number}, но с другими данными. Откройте его или начните новое задание.`,
      details,
    );
  }
  return { created: false, number: existing.number };
}

/** Получатель должен быть в справочнике (ADR-0015). */
async function requireRecipient(db: Kysely<DB>, recipientId: number): Promise<void> {
  const recipient = await db
    .selectFrom('recipients')
    .select('id')
    .where('id', '=', recipientId)
    .executeTakeFirst();
  if (recipient !== undefined) return;
  const message = 'Получатель не найден в справочнике';
  const details: ValidationErrorDetails = { issues: [{ path: ['recipientId'], message }] };
  throw new ApiError(400, 'validation_error', message, details);
}

/**
 * Задание, которое заменяет исправленное (ADR-0011): своё, «Отклонено» и ещё не заменено.
 * Чужое и несуществующее — `404`, как карточка; иначе — `422 action_unavailable`.
 * Вторую замену исключает и блокировка создания по инициатору: заменяемое задание — его же.
 */
async function replaceableTask(
  db: Kysely<DB>,
  initiatorId: number,
  number: number,
): Promise<{ number: number; version: number }> {
  const task = await db
    .selectFrom('tasks')
    .select(['number', 'version', 'status'])
    .where('number', '=', number)
    .where('initiator_id', '=', initiatorId)
    .executeTakeFirst();
  if (task === undefined) throw ApiError.notFound(`Задание № ${number} не найдено`);
  if (task.status !== 'rejected') {
    throw new ApiError(
      422,
      'action_unavailable',
      `Исправленное задание создаётся только вместо отклонённого, а задание № ${number} — «${STATUS_LABELS[task.status]}».`,
    );
  }
  const replacement = await db
    .selectFrom('tasks')
    .select(['number', 'created_at'])
    .where('replaces_number', '=', number)
    .executeTakeFirst();
  if (replacement !== undefined) {
    const details: AlreadyReplacedDetails = {
      replacedBy: { number: replacement.number, createdAt: replacement.created_at.toISOString() },
    };
    throw new ApiError(
      422,
      'action_unavailable',
      `Задание № ${number} уже заменено исправленным заданием № ${replacement.number}.`,
      details,
    );
  }
  return { number: task.number, version: task.version };
}

/**
 * Похожее задание: тот же инициатор, получатель и сумма за последние 10 минут (ADR-0003).
 * Заменяемое отклонённое задание похожим не считается.
 */
async function refuseIfSimilar(
  db: Kysely<DB>,
  initiatorId: number,
  command: CreateTaskCommand,
  now: Date,
): Promise<void> {
  const similar = await db
    .selectFrom('tasks')
    .select(['number', 'created_at'])
    .where('initiator_id', '=', initiatorId)
    .where('recipient_id', '=', command.recipientId)
    .where('amount_kopecks', '=', String(command.amountKopecks))
    .where('created_at', '>', new Date(now.getTime() - SIMILAR_WINDOW_MS))
    .$if(command.replacesNumber !== null, (qb) =>
      qb.where('number', '<>', command.replacesNumber ?? 0),
    )
    .orderBy('created_at', 'desc')
    .limit(1)
    .executeTakeFirst();
  if (similar === undefined) return;
  const details: SimilarTaskDetails = {
    similarTask: { number: similar.number, createdAt: similar.created_at.toISOString() },
  };
  throw new ApiError(
    409,
    'similar_task_exists',
    `За последние ${SIMILAR_TASK_WINDOW_MINUTES} минут вы уже создали задание № ${similar.number} этому получателю на ту же сумму. Если это другая выплата, отметьте «Это отдельное задание».`,
    details,
  );
}
