/**
 * Мир для сценариев логического прототипа. Он играет роль модулей приложения (фоновый процесс,
 * входящие сообщения, действия оператора с версией карточки, сверка) и исполнителя, а правила
 * берёт только из публичного интерфейса ядра. Исполнитель здесь — упрощённый эмулятор из
 * прототипа, со счётчиком исполнений.
 */
import {
  applyAttemptOutcome,
  applyInfo,
  applyOperatorAction,
  applyStatusQueryOutcome,
  createTask,
  dueAction,
  initiatorView,
  reconcileOperation,
  reconcileTask,
  renderText,
  startAttempt,
  stateReasons,
  statusOf,
  techStateOf,
  type AttemptOutcome,
  type ReconciliationItem,
  type AttemptTrigger,
  type Decision,
  type ExecutorInfo,
  type InfoSource,
  type OperatorAction,
  type QueueReason,
  type QueueRecordKind,
  type StatusQueryOutcome,
  type StatusQueryRecordedOutcome,
  type TaskRules,
  type Verdict,
} from '../../src/rules/index.js';
import { moment, T0, THRESHOLDS } from './fixtures.js';

type Content = 'normal' | 'blocked';

interface QueueRecord {
  kind: QueueRecordKind;
  description: string;
  resolved: boolean;
}

export interface WorldTask {
  id: string;
  number: number;
  key: string;
  content: Content;
  rules: TaskRules;
  version: number;
  received: ExecutorInfo[];
  verdicts: Array<{ source: InfoSource; info: ExecutorInfo; verdict: Verdict }>;
  records: QueueRecord[];
  attempts: Array<{ at: Date; trigger: AttemptTrigger; outcome: AttemptOutcome['kind'] }>;
  queries: Array<{ at: Date; by: 'system' | 'operator'; outcome: StatusQueryRecordedOutcome }>;
  history: string[];
  replacedByNumber: number | null;
  /** Кто закрыл задание: его пишет модуль, а не ядро. */
  closedBy: string | null;
}

type OpState = 'accepted' | 'executed' | 'rejected';

interface ExecutorOperation {
  key: string;
  content: Content;
  state: OpState;
  seq: number;
  executions: number;
  paymentDocument: string | null;
  execAt: Date | null;
  reason: string | null;
}

interface ExecutorMessage {
  key: string;
  info: ExecutorInfo;
}

export interface ExecutorModes {
  available: boolean;
  response: 'normal' | 'lose' | 'format';
  outgoing: 'deliver' | 'hold' | 'lose' | 'corrupt';
  autoExecute: boolean;
  /** Дефект: каждая попытка — новая операция (сценарий 12). */
  defect: boolean;
}

export type OperatorResult = { ok: true } | { ok: false; reason: string };

export class World {
  now = T0;
  readonly tasks: WorldTask[] = [];
  readonly unparsed: string[] = [];
  readonly executor: ExecutorModes = {
    available: true,
    response: 'normal',
    outgoing: 'deliver',
    autoExecute: false,
    defect: false,
  };
  private readonly operations = new Map<string, ExecutorOperation>();
  private held: ExecutorMessage[] = [];
  private paymentDocuments = 0;

  // ------------------------------------------------------------ инициатор

  create(content: Content = 'normal'): WorldTask {
    const n = this.tasks.length + 1;
    const task: WorldTask = {
      id: `T${n}`,
      number: 1023 + n,
      key: `op-${n}`,
      content,
      rules: createTask(this.now),
      version: 1,
      received: [],
      verdicts: [],
      records: [],
      attempts: [],
      queries: [],
      history: ['Задание создано'],
      replacedByNumber: null,
      closedBy: null,
    };
    this.tasks.push(task);
    this.advance(0);
    return task;
  }

  /** «Создать исправленное» — правило модуля заданий: только у «Отклонено» без замены. */
  createCorrected(id: string): WorldTask | null {
    const source = this.task(id);
    if (statusOf(source.rules) !== 'rejected' || source.replacedByNumber !== null) return null;
    const corrected = this.create('normal');
    source.replacedByNumber = corrected.number;
    return corrected;
  }

  // ------------------------------------------------------------ время и фоновый процесс

  tick(minutes: number): void {
    this.advance(minutes);
  }

  private advance(minutes: number): void {
    const until = this.now.getTime() + minutes * 60_000;
    for (;;) {
      const due = this.tasks
        .filter((t) => dueAction(t.rules) !== null && t.rules.nextActionAt !== null)
        .filter((t) => t.rules.nextActionAt!.getTime() <= until)
        .sort((a, b) => a.rules.nextActionAt!.getTime() - b.rules.nextActionAt!.getTime())[0];
      if (!due) break;
      this.now = new Date(Math.max(this.now.getTime(), due.rules.nextActionAt!.getTime()));
      if (dueAction(due.rules) === 'attempt') this.attempt(due);
      else this.query(due, 'system');
    }
    this.now = new Date(until);
  }

  private ctx() {
    return { now: this.now, thresholds: THRESHOLDS };
  }

  private commit(task: WorldTask, decision: Decision): void {
    task.rules = decision.task;
    if (decision.versionChanged) task.version += 1;
    for (const r of decision.queueRecords) task.records.push({ ...r, resolved: false });
    for (const e of decision.initiatorEvents) task.history.push(renderText(e.text, moment));
  }

  private noteInfo(task: WorldTask, source: InfoSource, info: ExecutorInfo, verdict: Verdict) {
    task.received.push(info);
    task.verdicts.push({ source, info, verdict });
  }

  private attempt(task: WorldTask): void {
    const start = startAttempt(task.rules, this.ctx());
    this.commit(task, start);
    const { outcome, emitted } = this.executorReceive(task);
    const decision = applyAttemptOutcome(
      task.rules,
      { outcome, received: task.received },
      this.ctx(),
    );
    if ('info' in outcome && decision.verdict) {
      this.noteInfo(task, 'attempt', outcome.info, decision.verdict);
    }
    this.commit(task, decision);
    task.attempts.push({ at: this.now, trigger: start.trigger, outcome: outcome.kind });
    this.emit(emitted);
  }

  private query(task: WorldTask, by: 'system' | 'operator'): void {
    const op = this.operations.get(task.key);
    const outcome: StatusQueryOutcome = !this.executor.available
      ? { kind: 'temporary_failure' }
      : op
        ? { kind: 'info_received', info: toInfo(op) }
        : { kind: 'not_found' };
    const decision = applyStatusQueryOutcome(
      task.rules,
      { outcome, received: task.received, initiatedBy: by },
      this.ctx(),
    );
    if (outcome.kind === 'info_received' && decision.verdict) {
      this.noteInfo(task, 'status_query', outcome.info, decision.verdict);
    }
    this.commit(task, decision);
    task.queries.push({ at: this.now, by, outcome: decision.recordedOutcome });
  }

  private receiveMessage(message: ExecutorMessage, corrupt: boolean): void {
    if (corrupt) {
      this.unparsed.push(`{"key":"${message.key}","seq":${message.info.seq},"kind":"\uFFFD`);
      return;
    }
    const task = this.tasks.find((t) => t.key === message.key);
    if (!task) return;
    const decision = applyInfo(
      task.rules,
      { info: message.info, source: 'message', received: task.received },
      this.ctx(),
    );
    this.noteInfo(task, 'message', message.info, decision.verdict);
    this.commit(task, decision);
  }

  // ------------------------------------------------------------ оператор

  /** Действие оператора `by` по карточке, открытой на версии `seenVersion`. */
  operator(
    id: string,
    action: OperatorAction,
    seenVersion: number,
    by = 'Олег Миронов',
  ): OperatorResult {
    const task = this.task(id);
    if (seenVersion !== task.version) return { ok: false, reason: 'task_changed' };
    const hasOpenQueueRecords = task.records.some((r) => !r.resolved);
    const result = applyOperatorAction(task.rules, action, {
      ...this.ctx(),
      hasOpenQueueRecords,
    });
    if (!result.ok) return result;
    this.commit(task, result.decision);
    if (action.kind === 'consider_done') task.closedBy = by;
    if (action.kind === 'resolve') for (const r of task.records) r.resolved = true;
    if (action.kind === 'query_state') this.query(task, 'operator');
    this.advance(0);
    return { ok: true };
  }

  /**
   * Сверка: сведения исполнителя, которые не противоречат нашим, применяются по общим правилам
   * с источником «сверка»; сохраняются только применённые. Возвращает категории несовпадений
   * по ключу операции (пусто — совпадает).
   */
  reconcile(): Map<string, ReconciliationItem['category'][]> {
    const found = new Map<string, ReconciliationItem['category'][]>();
    for (const task of this.tasks) {
      const op = this.operations.get(task.key);
      const operation = op ? { info: toInfo(op), executionCount: op.executions } : null;
      const { decision, items } = reconcileTask(task.rules, operation, task.received, this.ctx());
      if (decision !== null && operation !== null) {
        this.noteInfo(task, 'reconciliation', operation.info, decision.verdict);
        this.commit(task, decision);
      }
      found.set(
        task.id,
        items.map((item) => item.category),
      );
    }
    const ours = new Set(this.tasks.map((task) => task.key));
    for (const op of this.operations.values()) {
      if (ours.has(op.key)) continue;
      const items = reconcileOperation({ info: toInfo(op), executionCount: op.executions });
      found.set(
        op.key,
        items.map((item) => item.category),
      );
    }
    return found;
  }

  // ------------------------------------------------------------ исполнитель

  set<K extends keyof ExecutorModes>(field: K, value: ExecutorModes[K]): void {
    this.executor[field] = value;
  }

  execute(id: string): void {
    const op = this.operations.get(this.task(id).key)!;
    const emitted: ExecutorMessage[] = [];
    this.executeOperation(op, emitted);
    this.emit(emitted);
  }

  /** Исполнитель меняет итог: «выплата возвращена» (сценарий 5). */
  reverse(id: string): void {
    const op = this.operations.get(this.task(id).key)!;
    const emitted: ExecutorMessage[] = [];
    op.reason = 'Выплата возвращена';
    this.exSetState(op, 'rejected', emitted);
    this.emit(emitted);
  }

  deliverHeld(id: string, kind: ExecutorInfo['kind']): void {
    const key = this.task(id).key;
    const message = this.held.find((m) => m.key === key && m.info.kind === kind)!;
    this.held = this.held.filter((m) => m !== message);
    this.receiveMessage(message, false);
  }

  executions(id: string): number {
    return this.operations.get(this.task(id).key)?.executions ?? 0;
  }

  private executorReceive(task: WorldTask): {
    outcome: AttemptOutcome;
    emitted: ExecutorMessage[];
  } {
    const emitted: ExecutorMessage[] = [];
    if (!this.executor.available) return { outcome: { kind: 'temporary_failure' }, emitted };
    if (this.executor.response === 'format') return { outcome: { kind: 'format_error' }, emitted };
    let op = this.operations.get(task.key);
    if (!op) {
      op = {
        key: task.key,
        content: task.content,
        state: 'accepted',
        seq: 0,
        executions: 0,
        paymentDocument: null,
        execAt: null,
        reason: null,
      };
      this.operations.set(task.key, op);
      this.exIntake(op, emitted);
    } else if (this.executor.defect) {
      this.exIntake(op, emitted);
    }
    if (this.executor.response === 'lose')
      return { outcome: { kind: 'temporary_failure' }, emitted };
    const info = toInfo(op);
    return {
      outcome:
        info.kind === 'rejection' && info.seq === 1
          ? { kind: 'rejected', info }
          : { kind: 'receipt', info },
      emitted,
    };
  }

  private exIntake(op: ExecutorOperation, emitted: ExecutorMessage[]): void {
    if (op.content === 'blocked') {
      op.reason = 'Получатель заблокирован';
      this.exSetState(op, 'rejected', emitted);
      return;
    }
    this.exSetState(op, 'accepted', emitted);
    if (this.executor.autoExecute) this.executeOperation(op, emitted);
  }

  private executeOperation(op: ExecutorOperation, emitted: ExecutorMessage[]): void {
    op.executions += 1;
    op.paymentDocument = `ПП-${String(++this.paymentDocuments).padStart(4, '0')}`;
    op.execAt = this.now;
    this.exSetState(op, 'executed', emitted);
  }

  private exSetState(op: ExecutorOperation, state: OpState, emitted: ExecutorMessage[]): void {
    op.seq += 1;
    op.state = state;
    emitted.push({ key: op.key, info: toInfo(op) });
  }

  private emit(emitted: ExecutorMessage[]): void {
    for (const message of emitted) {
      if (!this.executor.available || this.executor.outgoing === 'hold') this.held.push(message);
      else if (this.executor.outgoing === 'deliver') this.receiveMessage(message, false);
      else if (this.executor.outgoing === 'corrupt') this.receiveMessage(message, true);
    }
  }

  // ------------------------------------------------------------ что видно снаружи

  task(id: string): WorldTask {
    return this.tasks.find((t) => t.id === id)!;
  }

  status(id: string) {
    return statusOf(this.task(id).rules);
  }

  tech(id: string) {
    return techStateOf(this.task(id).rules);
  }

  /** Причины очереди оператора: вычисляемые и неразобранные записи. */
  reasons(id: string): QueueReason[] {
    const task = this.task(id);
    return [
      ...stateReasons(task.rules, this.ctx()).map((r) => r.reason),
      ...task.records.filter((r) => !r.resolved).map((r) => r.kind),
    ];
  }

  initiator(id: string) {
    const task = this.task(id);
    const view = initiatorView(task.rules, {
      ...this.ctx(),
      replacedByNumber: task.replacedByNumber,
      closedByName: task.closedBy,
    });
    return { ...view, text: renderText(view.text, moment) };
  }

  /** Вердикты сведений по заданию в порядке получения. */
  verdicts(id: string): Array<[InfoSource, ExecutorInfo['kind'], Verdict]> {
    return this.task(id).verdicts.map((v) => [v.source, v.info.kind, v.verdict]);
  }
}

function toInfo(op: ExecutorOperation): ExecutorInfo {
  switch (op.state) {
    case 'accepted':
      return { kind: 'receipt', seq: op.seq };
    case 'executed':
      return {
        kind: 'result',
        seq: op.seq,
        paymentDocument: op.paymentDocument!,
        executedAt: op.execAt!,
      };
    case 'rejected':
      return { kind: 'rejection', seq: op.seq, reasonCode: 'rejected', reasonText: op.reason! };
  }
}
