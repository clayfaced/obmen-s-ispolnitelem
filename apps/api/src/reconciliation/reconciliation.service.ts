import { Inject, Injectable, Logger } from '@nestjs/common';
import type { Kysely } from 'kysely';
import { appendAudit } from '../audit/audit-log.js';
import { discrepancyFoundSummary, reconciliationFinishedSummary } from '../audit/exchange-texts.js';
import { DATABASE } from '../db/database.module.js';
import type { Database } from '../db/database.js';
import type { DB } from '../db/schema.generated.js';
import { type OperationState, operationStateSchema } from '../exchange/executor-contract.js';
import { receivedInfo, saveInfo } from '../exchange/executor-info.js';
import {
  ExecutorClient,
  ExecutorRequestFailed,
  type PeriodOperation,
} from '../exchange/executor-client.js';
import {
  addSeconds,
  alreadyResolved,
  type ExecutorOperation,
  RECONCILIATION_CATEGORIES,
  type ReconciliationCategory,
  type ReconciliationItem,
  reconcileOperation,
  reconcileTask,
  type RuleContext,
  statusOf,
  type TaskRules,
  techStateOf,
} from '../rules/index.js';
import type { Settings } from '../settings/settings.js';
import { SETTINGS } from '../settings/settings.module.js';
import { TASK_RULES_COLUMNS, taskRulesFromRow } from '../tasks/task-row.js';
import { type LockedTask, writeDecision } from '../tasks/write-decision.js';
import type { StoredExecutorOperation, StoredTaskSnapshot } from './reconciliation-snapshots.js';

/** Период создания заданий: начало включительно, конец не включая. */
export interface ReconciliationPeriod {
  from: Date;
  to: Date;
}

/** Операция исполнителя для сверки: сведения, счётчик и снимок для страницы запуска. */
interface KnownOperation {
  operation: ExecutorOperation;
  snapshot: StoredExecutorOperation;
}

type Totals = Record<ReconciliationCategory, number>;

/** Несовпадение вместе с записью очереди, к которой оно относится. */
interface SettledItem {
  item: ReconciliationItem;
  /** Запись очереди расхождения; у применённых сведений — `null`. */
  recordId: string | null;
  /** Запись поставлена в очередь этим запуском. */
  created: boolean;
}

/** Чьи несовпадения: задание (или только ключ операции, которой нет у нас) и снимки сторон. */
interface MismatchTarget {
  operationKey: string;
  taskNumber: number | null;
  ours: StoredTaskSnapshot | null;
  theirs: StoredExecutorOperation | null;
}

/**
 * Сверка (ADR-0009, ADR-0016; спецификация, «Сверка»): оператор запускает её за период, и она
 * выполняется прямо в запросе.
 *
 * 1. Запуск записывается в состоянии «идёт» вместе с записью журнала от имени оператора.
 * 2. Исполнитель отдаёт список операций за период, расширенный вперёд на срок действия попытки
 *    с запасом: задание, созданное в конце периода, могло зарегистрироваться позже.
 * 3. Задания периода сравниваются с операциями по ключу операции. Совпадающие не трогаются;
 *    по остальным — короткая транзакция: задание под `FOR UPDATE`, решение ядра
 *    (`reconcileTask`), применённые сведения с источником «сверка» и ссылкой на запуск
 *    (в журнале — от имени Системы, ADR-0014), несовпадения — в запуск.
 * 4. Операции, ключа которых нет ни у одного задания, — расхождения без задания.
 * 5. Итоги по категориям и запись журнала. Исполнитель не ответил — запуск «не завершён».
 *
 * Каждое расхождение — запись очереди «Расхождение по сверке» (ADR-0016) со ссылкой на запуск и
 * отпечатком содержания (`settle`). Повторная сверка находит запись с тем же отпечатком: открытую
 * не дублирует, а уже разобранную заново не поднимает — категория «уже разобрано».
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger('Сверка');

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(SETTINGS) private readonly settings: Settings,
    private readonly executor: ExecutorClient,
  ) {}

  /** Запускает сверку и доводит её до конца; возвращает идентификатор запуска. */
  async start(operatorId: number, period: ReconciliationPeriod): Promise<string> {
    const startedAt = new Date();
    const runId = await this.db.transaction().execute(async (trx) => {
      const run = await trx
        .insertInto('reconciliation_runs')
        .values({
          started_by: operatorId,
          started_at: startedAt,
          period_from: period.from,
          period_to: period.to,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await appendAudit(trx, {
        at: startedAt,
        actorId: operatorId,
        action: 'reconciliation',
        object: 'reconciliation_run',
        reconciliationRunId: run.id,
        summary: 'Сверка запущена',
        details: { from: period.from.toISOString(), to: period.to.toISOString() },
      });
      return run.id;
    });
    const fields = { runId, operatorId, from: period.from, to: period.to };
    this.logger.log(fields, 'Сверка запущена');

    try {
      const outcome = await this.reconcile(runId, period);
      const finishedAt = new Date();
      await this.db.transaction().execute(async (trx) => {
        await trx
          .updateTable('reconciliation_runs')
          .set({
            state: 'completed',
            finished_at: finishedAt,
            task_count: outcome.taskCount,
            operation_count: outcome.operationCount,
            totals: JSON.stringify(outcome.totals),
          })
          .where('id', '=', runId)
          .execute();
        await appendAudit(trx, {
          at: finishedAt,
          actorId: operatorId,
          action: 'reconciliation',
          object: 'reconciliation_run',
          reconciliationRunId: runId,
          summary: reconciliationFinishedSummary(outcome.totals, outcome.critical),
          details: { ...outcome.totals, critical: outcome.critical },
        });
      });
      this.logger.log(
        { ...fields, ...outcome, durationMs: finishedAt.getTime() - startedAt.getTime() },
        'Сверка завершена',
      );
    } catch (error) {
      const failed = error instanceof ExecutorRequestFailed;
      const reason = failed
        ? `Исполнитель не отдал список операций: ${error.detail}`
        : 'Внутренняя ошибка приложения';
      await this.fail(runId, operatorId, reason);
      if (!failed) throw error;
      this.logger.warn({ ...fields, detail: error.detail }, 'Сверка не завершена');
    }
    return runId;
  }

  private async reconcile(runId: string, period: ReconciliationPeriod) {
    const { attemptTtlSeconds, attemptTtlMarginSeconds } = this.settings.thresholds;
    const listed = await this.executor.listOperations(
      period.from,
      addSeconds(period.to, attemptTtlSeconds + attemptTtlMarginSeconds),
    );
    const operations = new Map(listed.map((item) => [item.operationKey, known(item)]));

    const tasks = await this.db
      .selectFrom('tasks')
      .select([...TASK_RULES_COLUMNS, 'number', 'operation_key'])
      .where('created_at', '>=', period.from)
      .where('created_at', '<', period.to)
      .orderBy('number')
      .execute();

    const totals = Object.fromEntries(RECONCILIATION_CATEGORIES.map((c) => [c, 0])) as Totals;
    let critical = 0;
    const count = (settled: readonly SettledItem[]) => {
      if (settled.length === 0) totals.match += 1;
      for (const { item } of settled) {
        totals[item.category] += 1;
        if (item.critical) critical += 1;
      }
    };

    for (const row of tasks) {
      const key = row.operation_key.toLowerCase();
      let operation = operations.get(key) ?? null;
      operations.delete(key);
      // Совпадающее по снимку не меняется: новые сведения только добавили бы повторы.
      const seen = reconcileTask(
        taskRulesFromRow(row),
        operation?.operation ?? null,
        [],
        this.ctx(),
      );
      if (seen.items.length === 0) {
        count([]);
        continue;
      }
      // «У исполнителя операции нет» — только после запроса по ключу: операция могла
      // зарегистрироваться позже расширенного периода или пока шла сверка.
      if (operation === null) operation = await this.confirm(row.operation_key);
      count(await this.reconcileOne(runId, row.number, operation));
    }

    const foreign = await this.foreignOperations([...operations.keys()]);
    for (const key of foreign) {
      const operation = operations.get(key)!;
      count(await this.reconcileForeign(runId, key, operation));
    }

    return { taskCount: tasks.length, operationCount: listed.length, totals, critical };
  }

  /** Задание под блокировкой: решение ядра, применённые сведения и несовпадения — одной транзакцией. */
  private reconcileOne(
    runId: string,
    number: number,
    operation: KnownOperation | null,
  ): Promise<SettledItem[]> {
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .selectFrom('tasks')
        .select([...TASK_RULES_COLUMNS, 'number', 'operation_key', 'version'])
        .where('number', '=', number)
        .forUpdate()
        .executeTakeFirstOrThrow();
      const task: LockedTask = {
        number: row.number,
        operationKey: row.operation_key,
        version: row.version,
      };
      const rules = taskRulesFromRow(row);
      const now = new Date();
      const info = operation?.operation.info ?? null;
      const received = info === null ? [] : await receivedInfo(trx, number, info.seq);
      const { decision, items } = reconcileTask(
        rules,
        operation?.operation ?? null,
        received,
        this.ctx(now),
      );

      const target: MismatchTarget = {
        operationKey: row.operation_key,
        taskNumber: number,
        ours: taskSnapshot(rules),
        theirs: operation?.snapshot ?? null,
      };
      const settled = await this.settle(trx, runId, target, items, now);

      let version = task.version;
      if (decision !== null && info !== null && operation !== null) {
        await saveInfo(trx, {
          taskNumber: number,
          origin: { source: 'reconciliation', reconciliationRunId: runId },
          info,
          raw: operation.snapshot.raw,
          receivedAt: now,
          verdict: decision.verdict,
        });
        version = await writeDecision(trx, task, decision, {
          now,
          actorId: null,
          reconciliationRunId: runId,
        });
      }
      // Новая запись очереди меняет версию карточки (ADR-0016), если её не сменило решение.
      if (version === task.version && settled.some((entry) => entry.created)) {
        version += 1;
        await trx
          .updateTable('tasks')
          .set({ version, updated_at: now })
          .where('number', '=', number)
          .execute();
      }
      await this.recordFound(trx, runId, target, settled, { now, taskVersion: version });
      await this.saveMismatches(trx, runId, settled, target);
      return settled;
    });
  }

  /** Операция, которой нет у нас: расхождения без задания — своей транзакцией. */
  private reconcileForeign(
    runId: string,
    operationKey: string,
    operation: KnownOperation,
  ): Promise<SettledItem[]> {
    return this.db.transaction().execute(async (trx) => {
      const now = new Date();
      const target: MismatchTarget = {
        operationKey,
        taskNumber: null,
        ours: null,
        theirs: operation.snapshot,
      };
      const items = reconcileOperation(operation.operation);
      const settled = await this.settle(trx, runId, target, items, now);
      await this.recordFound(trx, runId, target, settled, { now, taskVersion: null });
      await this.saveMismatches(trx, runId, settled, target);
      return settled;
    });
  }

  /**
   * Записи очереди расхождений (ADR-0009, ADR-0016) по отпечатку содержания в пределах ключа
   * операции:
   * - открытая запись с тем же отпечатком — расхождение уже в очереди, вторая не нужна;
   * - разобранная — «уже разобрано»: только считаем, запись не создаём;
   * - иначе — новая запись «Расхождение по сверке» со ссылкой на запуск. Открытая запись на одно
   *   содержание одна (уникальный индекс): если одновременная сверка успела поставить её раньше,
   *   расхождение относится к ней.
   */
  private async settle(
    trx: Kysely<DB>,
    runId: string,
    target: MismatchTarget,
    items: readonly ReconciliationItem[],
    now: Date,
  ): Promise<SettledItem[]> {
    const settled: SettledItem[] = [];
    for (const item of items) {
      const { fingerprint } = item;
      if (fingerprint === null) {
        settled.push({ item, recordId: null, created: false });
        continue;
      }
      const known = await this.knownRecord(trx, target.operationKey, fingerprint);
      if (known !== undefined) {
        const resolved = known.resolved_at !== null;
        settled.push({
          item: resolved ? alreadyResolved(item) : item,
          recordId: known.id,
          created: false,
        });
        continue;
      }
      const inserted = await trx
        .insertInto('queue_records')
        .values({
          kind: 'discrepancy',
          task_number: target.taskNumber,
          operation_key: target.operationKey,
          critical: item.critical,
          summary: item.summary,
          description: item.description,
          fingerprint,
          reconciliation_run_id: runId,
          created_at: now,
        })
        .onConflict((conflict) =>
          conflict
            .columns(['operation_key', 'fingerprint'])
            .where('fingerprint', 'is not', null)
            .where('resolved_at', 'is', null)
            .doNothing(),
        )
        .returning('id')
        .executeTakeFirst();
      if (inserted !== undefined) {
        settled.push({ item, recordId: inserted.id, created: true });
        continue;
      }
      const open = await this.knownRecord(trx, target.operationKey, fingerprint);
      if (open === undefined) throw new Error('Открытая запись расхождения пропала');
      settled.push({ item, recordId: open.id, created: false });
    }
    return settled;
  }

  /** Запись расхождения с этим содержанием: открытая, иначе последняя разобранная. */
  private knownRecord(trx: Kysely<DB>, operationKey: string, fingerprint: string) {
    return (
      trx
        .selectFrom('queue_records')
        .select(['id', 'resolved_at'])
        .where('operation_key', '=', operationKey)
        .where('fingerprint', '=', fingerprint)
        // По убыванию NULL первыми: открытая запись, затем разобранные, последняя первой.
        .orderBy('resolved_at', 'desc')
        .orderBy('id', 'desc')
        .limit(1)
        .executeTakeFirst()
    );
  }

  /**
   * Журнал действий: что сверка поставила в очередь (ADR-0014). Автор — Система, как у сведений,
   * которые применила сверка; ссылка — на запуск, где видно, кто его начал. У задания — объект
   * «задание» с версией карточки после записи, у операции без задания — «запись очереди».
   */
  private async recordFound(
    trx: Kysely<DB>,
    runId: string,
    target: MismatchTarget,
    settled: readonly SettledItem[],
    { now, taskVersion }: { now: Date; taskVersion: number | null },
  ): Promise<void> {
    for (const { item, recordId, created } of settled) {
      if (!created || recordId === null) continue;
      await appendAudit(trx, {
        at: now,
        actorId: null,
        action: 'reconciliation',
        object: target.taskNumber === null ? 'queue_record' : 'task',
        taskNumber: target.taskNumber,
        taskVersion,
        queueRecordId: recordId,
        reconciliationRunId: runId,
        summary: discrepancyFoundSummary(item),
        details: {
          queueRecordId: recordId,
          category: item.category,
          critical: item.critical,
          operationKey: target.operationKey,
        },
      });
    }
  }

  /** Операция по ключу запросом состояния: `null` — исполнитель её не знает. */
  private async confirm(operationKey: string): Promise<KnownOperation | null> {
    const reply = await this.executor.queryState(operationKey);
    switch (reply.outcome.kind) {
      case 'not_found':
        return null;
      case 'info_received': {
        const { info } = reply.outcome;
        // Запрос состояния счётчика исполнений не сообщает: двойное исполнение такой операции
        // покажет сверка периода, в котором она зарегистрирована.
        return {
          operation: { info, executionCount: info.kind === 'result' ? 1 : 0 },
          snapshot: operationSnapshot(info, operationStateSchema.parse(reply.rawInfo), null),
        };
      }
      default:
        throw new ExecutorRequestFailed(
          `запрос состояния операции ${operationKey}: ${reply.detail ?? 'ответ не разобран'}`,
        );
    }
  }

  /** Ключи операций, которых нет ни у одного нашего задания, в том числе за другие периоды. */
  private async foreignOperations(keys: string[]): Promise<string[]> {
    if (keys.length === 0) return [];
    const ours = await this.db
      .selectFrom('tasks')
      .select('operation_key')
      .where('operation_key', 'in', keys)
      .execute();
    const known = new Set(ours.map((row) => row.operation_key.toLowerCase()));
    return keys.filter((key) => !known.has(key));
  }

  private async saveMismatches(
    db: Kysely<DB>,
    runId: string,
    settled: readonly SettledItem[],
    target: MismatchTarget,
  ): Promise<void> {
    if (settled.length === 0) return;
    const now = new Date();
    await db
      .insertInto('reconciliation_mismatches')
      .values(
        settled.map(({ item, recordId }) => ({
          run_id: runId,
          queue_record_id: recordId,
          category: item.category,
          critical: item.critical,
          operation_key: target.operationKey,
          task_number: target.taskNumber,
          summary: item.summary,
          description: item.description,
          ours: target.ours === null ? null : JSON.stringify(target.ours),
          theirs: target.theirs === null ? null : JSON.stringify(target.theirs.view),
          created_at: now,
        })),
      )
      .execute();
  }

  private async fail(runId: string, operatorId: number, reason: string): Promise<void> {
    const finishedAt = new Date();
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('reconciliation_runs')
        .set({ state: 'failed', finished_at: finishedAt, error: reason })
        .where('id', '=', runId)
        .execute();
      await appendAudit(trx, {
        at: finishedAt,
        actorId: operatorId,
        action: 'reconciliation',
        object: 'reconciliation_run',
        reconciliationRunId: runId,
        summary: `Сверка не завершена: ${reason}`,
      });
    });
  }

  private ctx(now = new Date()): RuleContext {
    return { now, thresholds: this.settings.thresholds };
  }
}

/** Операция из списка: счётчик исполнений — из списка. */
function known(item: PeriodOperation): KnownOperation {
  return {
    operation: { info: item.info, executionCount: item.executionCount },
    snapshot: operationSnapshot(item.info, item.raw, item.executionCount),
  };
}

function operationSnapshot(
  info: ExecutorOperation['info'],
  raw: OperationState,
  executionCount: number | null,
): StoredExecutorOperation {
  return {
    raw,
    view: {
      state: raw.state,
      registeredAt: raw.registeredAt,
      lastMessageNumber: info.seq,
      executionCount,
      result:
        info.kind === 'result'
          ? { paymentDocument: info.paymentDocument, executedAt: info.executedAt.toISOString() }
          : null,
      rejection:
        info.kind === 'rejection' ? { code: info.reasonCode, text: info.reasonText } : null,
    },
  };
}

/** Наше задание, каким сверка его увидела до применения сведений. */
function taskSnapshot(rules: TaskRules): StoredTaskSnapshot {
  return {
    status: statusOf(rules),
    techState: techStateOf(rules),
    receiptAt: rules.receiptAt?.toISOString() ?? null,
    result:
      rules.infoKind === 'result' && rules.paymentDocument !== null && rules.executedAt !== null
        ? { paymentDocument: rules.paymentDocument, executedAt: rules.executedAt.toISOString() }
        : null,
    rejection:
      rules.infoKind === 'rejection' && rules.rejectionCode !== null
        ? { code: rules.rejectionCode, text: rules.rejectionText ?? '' }
        : null,
  };
}
