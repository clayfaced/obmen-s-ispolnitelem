import type { Insertable } from 'kysely';
import {
  discrepancyFoundSummary,
  QUEUE_RECORD_RESOLVED_SUMMARIES,
  RECONCILIATION_STARTED_SUMMARY,
  reconciliationFinishedSummary,
} from '../audit/exchange-texts.js';
import type { AuditLog, QueueRecords } from '../db/schema.generated.js';
import {
  operationSnapshot,
  type StoredTaskSnapshot,
  taskSnapshot,
} from '../reconciliation/reconciliation-snapshots.js';
import {
  alreadyResolved,
  RECONCILIATION_CATEGORIES,
  type ReconciliationCategory,
  type ReconciliationItem,
  reconcileOperation,
  reconcileTask,
  type RuleThresholds,
} from '../rules/index.js';
import type { DemoRows } from './demo-rows.js';
import type { ExecutorState } from './task-simulation.js';
import type { TaskStory } from './task-story.js';

/** Запуск сверки в демо-данных: кто, когда и за какой период создания заданий. */
export interface DemoRun {
  id: string;
  operatorId: number;
  startedAt: Date;
  /** Начало периода включительно. */
  from: Date;
  /** Конец периода, не включая. */
  to: Date;
}

/** Сверка 5000 заданий идёт меньше секунды: найденное ставится в очередь через доли секунды. */
const FOUND_AFTER_MS = 400;
const FINISHED_AFTER_MS = 900;

/** Когда запуск видит задания и ставит расхождения в очередь. */
export function foundAt(run: DemoRun): Date {
  return new Date(run.startedAt.getTime() + FOUND_AFTER_MS);
}

/** Сколько заданий и операций было у запуска: их считает тот, кто знает все задания. */
export interface RunScope {
  tasks: number;
  operations: number;
}

interface Tally {
  totals: Record<ReconciliationCategory, number>;
  critical: number;
  /** Задания, у которых есть несовпадение: остальные задания периода совпадают. */
  mismatched: Set<number>;
}

/** Чьи несовпадения: задание или только ключ операции, которой нет у нас. */
interface Target {
  operationKey: string;
  taskNumber: number | null;
  ours: StoredTaskSnapshot | null;
  operation: ExecutorState | null;
}

/**
 * История сверки в демо-данных (ADR-0009, ADR-0014): запуски, их несовпадения и записи очереди
 * «Расхождение по сверке» — те же строки, что пишет `ReconciliationService`. Несовпадения
 * находит ядро правил (`reconcileTask`, `reconcileOperation`), запись очереди ищется по отпечатку
 * содержания: открытую запуск не дублирует, разобранную считает «уже разобрано». Сведений сверка
 * в демо-данных не применяет: у исполнителя заложены только расхождения.
 */
export class ReconciliationHistory {
  private readonly tallies = new Map<string, Tally>();

  constructor(
    private readonly rows: DemoRows,
    private readonly thresholds: RuleThresholds,
    readonly runs: readonly DemoRun[],
  ) {
    for (const run of runs) {
      this.tallies.set(run.id, {
        totals: Object.fromEntries(RECONCILIATION_CATEGORIES.map((c) => [c, 0])) as Tally['totals'],
        critical: 0,
        mismatched: new Set(),
      });
    }
  }

  /** Запуск видит задание и операцию исполнителя по его ключу (`null` — у исполнителя её нет). */
  seeTask(run: DemoRun, story: TaskStory, operation: ExecutorState | null): void {
    const at = foundAt(run);
    const { decision, items } = reconcileTask(
      story.rules,
      operation === null
        ? null
        : { info: operation.info, executionCount: operation.executionCount },
      [],
      { now: at, thresholds: this.thresholds },
    );
    if (decision !== null) {
      throw new Error(`Демо-данные: сверка применила бы сведения задания № ${story.task.number}`);
    }
    const target: Target = {
      operationKey: story.task.operationKey,
      taskNumber: story.task.number,
      ours: taskSnapshot(story.rules),
      operation,
    };
    this.settle(run, target, items, (item) => story.discrepancyFound(at, run.id, item));
  }

  /** Запуск видит операцию исполнителя, ключа которой нет ни у одного нашего задания. */
  seeForeign(run: DemoRun, operation: ExecutorState): void {
    const at = foundAt(run);
    const operationKey = operation.raw.operationKey;
    const items = reconcileOperation({
      info: operation.info,
      executionCount: operation.executionCount,
    });
    const target: Target = { operationKey, taskNumber: null, ours: null, operation };
    this.settle(run, target, items, (item) => this.foreignRecord(run, at, operationKey, item));
  }

  /** «Отметить разобранным» расхождение без задания: только комментарий, версии нет. */
  resolveForeign(at: Date, operatorId: number, operationKey: string, comment: string): void {
    const record = this.rows.queueRecords.find(
      (candidate) =>
        candidate.operation_key === operationKey &&
        candidate.task_number == null &&
        candidate.resolved_at == null,
    );
    if (record === undefined) {
      throw new Error(`Демо-данные: нет открытого расхождения по операции ${operationKey}`);
    }
    Object.assign(record, {
      resolved_by: operatorId,
      resolved_at: at,
      resolution_comment: comment,
    });
    const queueRecordId = String(record.id);
    this.audit({
      at,
      actor_id: operatorId,
      action: 'resolved',
      object: 'queue_record',
      queue_record_id: queueRecordId,
      reconciliation_run_id: record.reconciliation_run_id,
      summary: QUEUE_RECORD_RESOLVED_SUMMARIES.discrepancy,
      reason: comment,
      details: { queueRecordId, kind: 'discrepancy', recordSummary: record.summary },
    });
  }

  /**
   * Строки запусков и записи журнала о них — когда все задания уже прошли через запуски.
   * Задания периода без несовпадений совпадают.
   */
  finish(scopeOf: (run: DemoRun) => RunScope): void {
    for (const run of this.runs) {
      const tally = this.tally(run);
      const scope = scopeOf(run);
      const totals = { ...tally.totals, match: scope.tasks - tally.mismatched.size };
      const finishedAt = new Date(run.startedAt.getTime() + FINISHED_AFTER_MS);
      this.rows.reconciliationRuns.push({
        id: run.id,
        started_by: run.operatorId,
        started_at: run.startedAt,
        finished_at: finishedAt,
        period_from: run.from,
        period_to: run.to,
        state: 'completed',
        task_count: scope.tasks,
        operation_count: scope.operations,
        totals,
        error: null,
      });
      this.audit({
        at: run.startedAt,
        actor_id: run.operatorId,
        action: 'reconciliation',
        object: 'reconciliation_run',
        reconciliation_run_id: run.id,
        summary: RECONCILIATION_STARTED_SUMMARY,
        details: { from: run.from.toISOString(), to: run.to.toISOString() },
      });
      this.audit({
        at: finishedAt,
        actor_id: run.operatorId,
        action: 'reconciliation',
        object: 'reconciliation_run',
        reconciliation_run_id: run.id,
        summary: reconciliationFinishedSummary(totals, tally.critical),
        details: { ...totals, critical: tally.critical },
      });
    }
  }

  /**
   * Несовпадения запуска и записи очереди: открытая запись с тем же отпечатком — расхождение
   * уже в очереди; разобранная — «уже разобрано»; иначе новая запись (`create`).
   */
  private settle(
    run: DemoRun,
    target: Target,
    items: readonly ReconciliationItem[],
    create: (item: ReconciliationItem) => string,
  ): void {
    const tally = this.tally(run);
    const at = foundAt(run);
    for (const found of items) {
      if (found.fingerprint === null) throw new Error('Демо-данные: у расхождения нет отпечатка');
      const known = this.knownRecord(target.operationKey, found.fingerprint);
      const item = known?.resolved_at == null ? found : alreadyResolved(found);
      const recordId = known === undefined ? create(found) : String(known.id);
      this.rows.reconciliationMismatches.push({
        id: this.rows.id('reconciliationMismatch'),
        run_id: run.id,
        queue_record_id: recordId,
        category: item.category,
        critical: item.critical,
        operation_key: target.operationKey,
        task_number: target.taskNumber,
        summary: item.summary,
        description: item.description,
        ours: target.ours,
        theirs:
          target.operation === null
            ? null
            : operationSnapshot(
                target.operation.info,
                target.operation.raw,
                target.operation.executionCount,
              ).view,
        created_at: at,
      });
      tally.totals[item.category] += 1;
      if (item.critical) tally.critical += 1;
    }
    if (items.length > 0 && target.taskNumber !== null) tally.mismatched.add(target.taskNumber);
  }

  /** Запись расхождения с этим содержанием: открытая, иначе последняя разобранная. */
  private knownRecord(
    operationKey: string,
    fingerprint: string,
  ): Insertable<QueueRecords> | undefined {
    const same = this.rows.queueRecords.filter(
      (record) => record.operation_key === operationKey && record.fingerprint === fingerprint,
    );
    return (
      same.find((record) => record.resolved_at == null) ??
      same.toSorted(
        (a, b) =>
          new Date(b.resolved_at as Date).getTime() - new Date(a.resolved_at as Date).getTime(),
      )[0]
    );
  }

  /** Расхождение без задания: запись очереди и запись журнала от Системы. */
  private foreignRecord(
    run: DemoRun,
    at: Date,
    operationKey: string,
    item: ReconciliationItem,
  ): string {
    const queueRecordId = this.rows.id('queueRecord');
    this.rows.queueRecords.push({
      id: queueRecordId,
      kind: 'discrepancy',
      task_number: null,
      operation_key: operationKey,
      critical: item.critical,
      summary: item.summary,
      description: item.description,
      fingerprint: item.fingerprint,
      reconciliation_run_id: run.id,
      created_at: at,
    });
    this.audit({
      at,
      actor_id: null,
      action: 'reconciliation',
      object: 'queue_record',
      queue_record_id: queueRecordId,
      reconciliation_run_id: run.id,
      summary: discrepancyFoundSummary(item),
      details: {
        queueRecordId,
        category: item.category,
        critical: item.critical,
        operationKey,
      },
    });
    return queueRecordId;
  }

  private tally(run: DemoRun): Tally {
    const tally = this.tallies.get(run.id);
    if (tally === undefined) throw new Error(`Демо-данные: неизвестный запуск сверки ${run.id}`);
    return tally;
  }

  /** Запись журнала без задания: о запуске или о расхождении без задания. */
  private audit(entry: Omit<Insertable<AuditLog>, 'id' | 'task_number' | 'task_version'>): void {
    this.rows.auditLog.push({
      id: this.rows.id('audit'),
      task_number: null,
      task_version: null,
      message_id: null,
      queue_record_id: null,
      reconciliation_run_id: null,
      reason: null,
      details: null,
      ...entry,
    });
  }
}
