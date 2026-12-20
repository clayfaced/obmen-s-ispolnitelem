import type { Insertable } from 'kysely';
import {
  attemptSummary,
  discrepancyFoundSummary,
  messageSummary,
  QUEUE_RECORD_RESOLVED_SUMMARIES,
  replacedSummary,
  retryNowSummary,
  statusQuerySummary,
  unparsedMessageSummary,
  unparsedResolvedSummary,
} from '../audit/exchange-texts.js';
import type { Attempts, AuditAction, AuditObject, Json } from '../db/schema.generated.js';
import {
  applyAttemptOutcome,
  applyInfo,
  applyOperatorAction,
  applyStatusQueryOutcome,
  type AttemptOutcome,
  type AttemptTrigger,
  createTask,
  type Decision,
  type ExecutorInfo,
  type InfoSource,
  type OperatorAction,
  type QueueRecordKind,
  type ReconciliationItem,
  type RuleThresholds,
  startAttempt,
  type StatusQueryOutcome,
  type TaskRules,
  type Verdict,
} from '../rules/index.js';
import { taskRulesToRow } from '../task-store/task-row.js';
import { timelineDetails } from '../audit/timeline-text.js';
import type { DemoRows } from './demo-rows.js';

/** Что известно о задании до его истории: содержание и кто его создал. */
export interface TaskIdentity {
  number: number;
  operationKey: string;
  submissionKey: string;
  initiatorId: number;
  recipientId: number;
  /** Получатель в содержании выплаты: код и название уходят исполнителю. */
  recipient: { code: string; name: string };
  amountKopecks: number;
  purpose: string;
  createdAt: Date;
  replacesNumber: number | null;
}

/** Ответ исполнителя на попытку так, как его разобрал бы клиент исполнителя. */
export interface AttemptReply {
  outcome: AttemptOutcome;
  /** Состояние операции как прислал исполнитель. */
  rawInfo: unknown;
  unparsedBody: string | null;
  httpStatus: number | null;
  detail: string | null;
}

/** Ответ исполнителя на запрос состояния. */
export interface StatusQueryReply {
  outcome: StatusQueryOutcome;
  rawInfo: unknown;
  httpStatus: number | null;
  detail: string | null;
}

/** Попытка между захватом и записью исхода. */
export interface AttemptInFlight {
  id: string;
  number: number;
  trigger: AttemptTrigger;
  startedAt: Date;
  expiresAt: Date;
}

/**
 * История одного задания. Играет роль модулей приложения — фонового процесса, входящих
 * сообщений и действий оператора — и записывает те же строки, что записали бы они: решения
 * берёт только у ядра правил, поэтому поля задания, версия, записи очереди и хронология
 * получаются такими же, как при настоящем обмене.
 */
export class TaskStory {
  rules: TaskRules;
  version = 1;
  updatedAt: Date;
  closedBy: number | null = null;
  private attempts = 0;
  /** Строки попыток этого задания: исход дописывается на шаге 3. */
  private readonly attemptRows = new Map<string, Insertable<Attempts>>();
  /** Все полученные сведения: по ним ядро узнаёт точный повтор. */
  private readonly received: ExecutorInfo[] = [];

  constructor(
    private readonly rows: DemoRows,
    private readonly thresholds: RuleThresholds,
    readonly task: TaskIdentity,
    private readonly newAttemptId: (at: Date) => string,
  ) {
    this.rules = createTask(task.createdAt);
    this.updatedAt = task.createdAt;
    this.audit({
      at: task.createdAt,
      actorId: task.initiatorId,
      action: 'task_created',
      summary: 'Задание создано',
    });
  }

  /** Шаг 1 попытки: номер, идентификатор и срок действия записываются до отправки. */
  startAttempt(at: Date): AttemptInFlight {
    const start = startAttempt(this.rules, this.ruleContext(at));
    this.attempts += 1;
    const attempt: AttemptInFlight = {
      id: this.newAttemptId(at),
      number: this.attempts,
      trigger: start.trigger,
      startedAt: at,
      expiresAt: start.expiresAt,
    };
    const row: Insertable<Attempts> = {
      id: attempt.id,
      task_number: this.task.number,
      attempt_number: attempt.number,
      trigger: attempt.trigger,
      started_at: at,
      expires_at: attempt.expiresAt,
      outcome: 'sending',
    };
    this.rows.attempts.push(row);
    this.attemptRows.set(attempt.id, row);
    this.write(start, at, null);
    return attempt;
  }

  /** Шаг 3 попытки: исход по правилам ядра, сведения, журнал обмена и журнал действий. */
  finishAttempt(attempt: AttemptInFlight, at: Date, reply: AttemptReply): void {
    const { outcome } = reply;
    const info = 'info' in outcome ? outcome.info : null;
    const decision = applyAttemptOutcome(
      this.rules,
      { outcome, received: this.received },
      this.ruleContext(at),
    );
    const row = this.attemptRows.get(attempt.id);
    if (row === undefined) throw new Error('Попытка не захвачена');
    Object.assign(row, { outcome: outcome.kind, outcome_at: at, failure_detail: reply.detail });
    if (info !== null && decision.verdict !== null) {
      this.saveInfo(
        { source: 'attempt', attemptId: attempt.id },
        info,
        reply.rawInfo,
        at,
        decision.verdict,
      );
    }
    if (reply.unparsedBody !== null) {
      this.rows.executorMessages.push({
        id: this.rows.id('message'),
        source: 'attempt_response',
        received_at: at,
        body: reply.unparsedBody,
        operation_key: this.task.operationKey,
        task_number: this.task.number,
        parse_result: 'unparsed',
        attempt_id: attempt.id,
      });
    }
    this.audit({
      at,
      actorId: null,
      action: 'attempt',
      version: this.versionAfter(decision),
      summary: attemptSummary(attempt.number, outcome.kind, decision.verdict),
      details: {
        attemptId: attempt.id,
        attemptNumber: attempt.number,
        trigger: attempt.trigger,
        outcome: outcome.kind,
        verdict: decision.verdict,
        httpStatus: reply.httpStatus,
        detail: reply.detail,
      },
    });
    this.write(decision, at, null);
  }

  /** Автоматический запрос состояния, шаги 1–3. */
  statusQuery(startedAt: Date, at: Date, reply: StatusQueryReply): void {
    const { outcome } = reply;
    const info = outcome.kind === 'info_received' ? outcome.info : null;
    const decision = applyStatusQueryOutcome(
      this.rules,
      { outcome, received: this.received, initiatedBy: 'system' },
      this.ruleContext(at),
    );
    const statusQueryId = this.rows.id('statusQuery');
    this.rows.statusQueries.push({
      id: statusQueryId,
      task_number: this.task.number,
      initiated_by: 'system',
      started_at: startedAt,
      finished_at: at,
      outcome: decision.recordedOutcome,
      failure_detail: reply.detail,
    });
    if (info !== null && decision.verdict !== null) {
      this.saveInfo(
        { source: 'status_query', statusQueryId },
        info,
        reply.rawInfo,
        at,
        decision.verdict,
      );
    }
    this.audit({
      at,
      actorId: null,
      action: 'status_query',
      version: this.versionAfter(decision),
      summary: statusQuerySummary(decision.recordedOutcome, decision.verdict),
      details: {
        statusQueryId,
        outcome: decision.recordedOutcome,
        verdict: decision.verdict,
        httpStatus: reply.httpStatus,
        detail: reply.detail,
      },
    });
    this.write(decision, at, null);
  }

  /** Входящее сообщение исполнителя, разобранное: сведения применяются по правилам ядра. */
  message(at: Date, info: ExecutorInfo, body: string): void {
    const messageId = this.rows.id('message');
    this.rows.executorMessages.push({
      id: messageId,
      source: 'message',
      received_at: at,
      body,
      operation_key: this.task.operationKey,
      task_number: this.task.number,
      parse_result: 'parsed',
    });
    const decision = applyInfo(
      this.rules,
      { info, source: 'message', received: this.received },
      this.ruleContext(at),
    );
    this.saveInfo({ source: 'message', messageId }, info, JSON.parse(body), at, decision.verdict);
    this.audit({
      at,
      actorId: null,
      action: 'message',
      version: this.versionAfter(decision),
      messageId,
      summary: messageSummary(info, decision.verdict),
      details: { messageId, messageNumber: info.seq, kind: info.kind, verdict: decision.verdict },
    });
    this.write(decision, at, null);
  }

  /** Сообщение, которое не удалось разобрать: сохраняется как пришло, задание не меняется. */
  unparsedMessage(at: Date, body: string): void {
    const messageId = this.rows.id('message');
    this.rows.executorMessages.push({
      id: messageId,
      source: 'message',
      received_at: at,
      body,
      operation_key: this.task.operationKey,
      task_number: this.task.number,
      parse_result: 'unparsed',
    });
    this.audit({
      at,
      actorId: null,
      action: 'message',
      object: 'executor_message',
      version: null,
      messageId,
      summary: unparsedMessageSummary('unparsed'),
      details: { messageId, operationKey: this.task.operationKey, parseResult: 'unparsed' },
    });
  }

  /** «Считать выполненным» (ADR-0008): возвращает false, если действие сейчас недоступно. */
  close(at: Date, operatorId: number, reason: string): boolean {
    const result = applyOperatorAction(
      this.rules,
      { kind: 'consider_done', reason },
      { ...this.ruleContext(at), hasOpenQueueRecords: this.hasOpenQueueRecords() },
    );
    if (!result.ok) return false;
    this.closedBy = operatorId;
    this.write(result.decision, at, operatorId);
    return true;
  }

  /**
   * «Повторить сейчас» (ADR-0007): запись журнала о действии от оператора, затем решение ядра.
   * Попытки в пути нет — история не начинает действие, пока обмен идёт.
   */
  retryNow(at: Date, operatorId: number): void {
    const decision = this.operatorAction(at, { kind: 'retry_now' });
    this.audit({
      at,
      actorId: operatorId,
      action: 'retry_now',
      version: this.versionAfter(decision),
      summary: retryNowSummary(false),
    });
    this.write(decision, at, operatorId);
  }

  /** «Возобновить доставку» (ADR-0016): запись журнала пишет решение ядра от оператора. */
  resume(at: Date, operatorId: number): void {
    this.write(this.operatorAction(at, { kind: 'resume' }), at, operatorId);
  }

  /** «Отметить разобранным» открытую запись очереди этого вида с комментарием (ADR-0014). */
  resolveRecord(at: Date, operatorId: number, kind: QueueRecordKind, comment: string): void {
    const record = this.rows.queueRecords.find(
      (candidate) =>
        candidate.task_number === this.task.number &&
        candidate.kind === kind &&
        candidate.resolved_at == null,
    );
    if (record === undefined) {
      throw new Error(`Демо-данные: у задания № ${this.task.number} нет открытой записи ${kind}`);
    }
    const decision = this.operatorAction(at, { kind: 'resolve' });
    Object.assign(record, {
      resolved_by: operatorId,
      resolved_at: at,
      resolution_comment: comment,
    });
    const queueRecordId = String(record.id);
    this.audit({
      at,
      actorId: operatorId,
      action: 'resolved',
      object: 'queue_record',
      version: this.versionAfter(decision),
      queueRecordId,
      reconciliationRunId:
        record.reconciliation_run_id == null ? null : String(record.reconciliation_run_id),
      summary: QUEUE_RECORD_RESOLVED_SUMMARIES[kind],
      reason: comment,
      details: { queueRecordId, kind, recordSummary: record.summary },
    });
    this.write(decision, at, operatorId);
  }

  /** Оператор отметил разобранным неразобранное сообщение по заданию: задание не меняется. */
  resolveMessage(at: Date, operatorId: number, comment: string): void {
    const message = this.rows.executorMessages.find(
      (candidate) =>
        candidate.task_number === this.task.number &&
        candidate.parse_result !== 'parsed' &&
        candidate.resolved_at == null,
    );
    if (message === undefined) {
      throw new Error(`Демо-данные: у задания № ${this.task.number} нет неразобранного сообщения`);
    }
    Object.assign(message, {
      resolved_by: operatorId,
      resolved_at: at,
      resolution_comment: comment,
    });
    const messageId = String(message.id);
    this.audit({
      at,
      actorId: operatorId,
      action: 'resolved',
      object: 'executor_message',
      version: null,
      messageId,
      summary: unparsedResolvedSummary(message.source),
      reason: comment,
      details: {
        messageId,
        source: message.source,
        parseResult: message.parse_result ?? null,
        operationKey: message.operation_key ?? null,
      },
    });
  }

  /**
   * Сверка поставила расхождение по заданию в очередь (ADR-0009, ADR-0016): запись очереди
   * со ссылкой на запуск, новая версия карточки и запись журнала от Системы — как
   * `ReconciliationService`. Возвращает идентификатор записи.
   */
  discrepancyFound(at: Date, runId: string, item: ReconciliationItem): string {
    const queueRecordId = this.rows.id('queueRecord');
    this.rows.queueRecords.push({
      id: queueRecordId,
      kind: 'discrepancy',
      task_number: this.task.number,
      operation_key: this.task.operationKey,
      critical: item.critical,
      summary: item.summary,
      description: item.description,
      fingerprint: item.fingerprint,
      reconciliation_run_id: runId,
      created_at: at,
    });
    this.version += 1;
    this.updatedAt = at;
    this.audit({
      at,
      actorId: null,
      action: 'reconciliation',
      queueRecordId,
      reconciliationRunId: runId,
      summary: discrepancyFoundSummary(item),
      details: {
        queueRecordId,
        category: item.category,
        critical: item.critical,
        operationKey: this.task.operationKey,
      },
    });
    return queueRecordId;
  }

  /** Инициатор создал исправленное задание взамен этого отклонённого. */
  replacedBy(at: Date, number: number): void {
    this.audit({
      at,
      actorId: this.task.initiatorId,
      action: 'replaced',
      summary: replacedSummary(number),
    });
  }

  /** Строка задания для вставки: содержание, поля ядра, версия и время изменения. */
  taskRow() {
    return {
      number: this.task.number,
      operation_key: this.task.operationKey,
      initiator_id: this.task.initiatorId,
      recipient_id: this.task.recipientId,
      amount_kopecks: this.task.amountKopecks,
      purpose: this.task.purpose,
      submission_key: this.task.submissionKey,
      separate_task: false,
      replaces_number: this.task.replacesNumber,
      created_at: this.task.createdAt,
      updated_at: this.updatedAt,
      version: this.version,
      closed_by: this.closedBy,
      lease_expires_at: null,
      ...taskRulesToRow(this.rules),
    };
  }

  private hasOpenQueueRecords(): boolean {
    return this.rows.queueRecords.some(
      (record) => record.task_number === this.task.number && record.resolved_at == null,
    );
  }

  /** Действие оператора по правилам ядра. Недоступное — ошибка сценария демо-данных. */
  private operatorAction(at: Date, action: OperatorAction): Decision {
    const result = applyOperatorAction(this.rules, action, {
      ...this.ruleContext(at),
      hasOpenQueueRecords: this.hasOpenQueueRecords(),
    });
    if (!result.ok) {
      throw new Error(
        `Демо-данные: «${action.kind}» недоступно у задания № ${this.task.number}: ${result.reason}`,
      );
    }
    return result.decision;
  }

  private ruleContext(now: Date) {
    return { now, thresholds: this.thresholds };
  }

  private versionAfter(decision: Decision): number {
    return decision.versionChanged ? this.version + 1 : this.version;
  }

  /** То же, что `writeDecision`: поля задания, версия, записи очереди, хронология инициатора. */
  private write(decision: Decision, now: Date, actorId: number | null): void {
    this.rules = decision.task;
    if (decision.versionChanged) {
      this.version += 1;
      this.updatedAt = now;
    }
    for (const record of decision.queueRecords) {
      this.rows.queueRecords.push({
        id: this.rows.id('queueRecord'),
        kind: record.kind,
        task_number: this.task.number,
        operation_key: this.task.operationKey,
        // Столбец со значением по умолчанию: вставка пачкой передаёт отсутствующее поле как NULL.
        critical: false,
        summary: record.summary,
        description: record.description,
        created_at: now,
      });
    }
    for (const event of decision.initiatorEvents) {
      this.audit({
        at: now,
        actorId,
        action: event.kind,
        summary: event.summary,
        reason: event.reason ?? null,
        details: timelineDetails(event.text),
      });
    }
  }

  private saveInfo(
    origin:
      | { source: 'attempt'; attemptId: string }
      | { source: 'status_query'; statusQueryId: string }
      | { source: 'message'; messageId: string },
    info: ExecutorInfo,
    raw: unknown,
    receivedAt: Date,
    verdict: Verdict,
  ): void {
    this.received.push(info);
    const source: InfoSource = origin.source;
    this.rows.executorInfo.push({
      id: this.rows.id('info'),
      task_number: this.task.number,
      source,
      attempt_id: origin.source === 'attempt' ? origin.attemptId : null,
      status_query_id: origin.source === 'status_query' ? origin.statusQueryId : null,
      message_id: origin.source === 'message' ? origin.messageId : null,
      seq: info.seq,
      kind: info.kind,
      payment_document: info.kind === 'result' ? info.paymentDocument : null,
      executed_at: info.kind === 'result' ? info.executedAt : null,
      rejection_code: info.kind === 'rejection' ? info.reasonCode : null,
      rejection_text: info.kind === 'rejection' ? info.reasonText : null,
      raw: raw as Json,
      received_at: receivedAt,
      verdict,
    });
  }

  private audit(entry: {
    at: Date;
    actorId: number | null;
    action: AuditAction;
    object?: Exclude<AuditObject, 'reconciliation_run'>;
    /** Версия после действия; по умолчанию — текущая. */
    version?: number | null;
    messageId?: string;
    queueRecordId?: string;
    reconciliationRunId?: string | null;
    summary: string;
    reason?: string | null;
    details?: Json | null;
  }): void {
    this.rows.auditLog.push({
      id: this.rows.id('audit'),
      at: entry.at,
      actor_id: entry.actorId,
      action: entry.action,
      object: entry.object ?? 'task',
      task_number: this.task.number,
      task_version: entry.version === undefined ? this.version : entry.version,
      message_id: entry.messageId ?? null,
      queue_record_id: entry.queueRecordId ?? null,
      reconciliation_run_id: entry.reconciliationRunId ?? null,
      summary: entry.summary,
      reason: entry.reason ?? null,
      details: entry.details ?? null,
    });
  }
}
