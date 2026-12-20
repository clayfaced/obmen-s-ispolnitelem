import { dueAction, type ExecutorInfo, type QueueRecordKind } from '../rules/index.js';
import type { EmulatorOperation } from './demo-rows.js';
import type { SeededRandom } from './random.js';
import type { AttemptInFlight, AttemptReply, StatusQueryReply, TaskStory } from './task-story.js';

/** Как выглядит недоступность исполнителя для клиента приложения. */
export type OutageFailure = 'refused' | 'unavailable' | 'timeout';

export interface Rejection {
  code: string;
  message: string;
}

/** Поведение исполнителя по одной операции: сбои, отказ, срок исполнения. */
export interface ExecutorBehavior {
  /** Исполнитель недоступен: попытки и запросы получают временный сбой, сообщения ждут. */
  outage?: { from: Date; until: Date; failure: OutageFailure };
  /** Попытка с этим номером регистрирует операцию, но ответ на неё теряется. */
  lostResponseOn?: number;
  /** Ответ на попытку с этим номером приходит испорченным. */
  unparsedResponseOn?: number;
  /** Попытка с этим номером получает «ошибку формата». */
  formatErrorOn?: number;
  /** Отказ по содержанию: получатель заблокирован или сумма выше лимита. */
  rejection?: Rejection;
  /** Через сколько после регистрации операция исполняется; `null` — не исполняется. */
  executeAfterMs: number | null;
  /** Срок исполнения точным моментом вместо задержки после регистрации. */
  executeAt?: Date;
  /** До этого момента сообщения исполнителя до приложения не доходят. */
  holdMessagesUntil?: Date;
  /** Сообщение с результатом приходит испорченным. */
  garbledResult?: boolean;
  /** Противоречивый итог: после результата приходит сообщение с отказом. */
  contradiction?: { at: Date; rejection: Rejection };
  /** Нет защиты от повторов: каждая повторная попытка исполняет операцию ещё раз. */
  noIdempotency?: boolean;
  /** Через столько после исполнения исполнитель теряет исполнение у себя: операция снова принята. */
  revertExecutionAfterMs?: number;
  /** Через столько после отказа исполнитель всё же исполняет операцию и не сообщает об этом. */
  executeAfterRejectionMs?: number;
  /**
   * Через столько после отказа исполнитель возвращает операцию в работу и не сообщает об этом:
   * она снова принята и может быть исполнена.
   */
  acceptAfterRejectionMs?: number;
  /** Через столько после регистрации исполнитель теряет операцию: «такой операции нет». */
  loseOperationAfterMs?: number;
}

/** Действие оператора в истории задания. */
export type OperatorStep =
  | { kind: 'close'; reason: string }
  | { kind: 'resume' }
  | { kind: 'retry_now' }
  | { kind: 'resolve_record'; record: QueueRecordKind; comment: string }
  | { kind: 'resolve_message'; comment: string };

export interface OperatorAction {
  at: Date;
  operatorId: number;
  step: OperatorStep;
}

/** Операция у исполнителя в момент истории: сведения, как их отдал бы список, и счётчик. */
export interface ExecutorState {
  info: ExecutorInfo;
  raw: OperationView;
  executionCount: number;
}

/**
 * Событие истории вне обмена в заданный момент: сверка видит операцию исполнителя (`null` —
 * её нет), инициатор заменяет задание исправленным.
 */
export interface Checkpoint {
  at: Date;
  run: (operation: ExecutorState | null) => void;
}

export interface SimulationOptions {
  /** До какого момента идёт история: позже ничего не происходит. */
  until: Date;
  /** Действия операторов по времени. */
  operator?: readonly OperatorAction[];
  checkpoints?: readonly Checkpoint[];
  /** Таймаут запроса к исполнителю, мс. */
  timeoutMs: number;
  random: SeededRandom;
  /** Следующий номер платёжного документа исполнителя. */
  nextPaymentDocument: () => string;
}

/** Событие истории: момент и что произойдёт. Равные моменты — в порядке добавления. */
interface Scheduled {
  at: number;
  order: number;
  run: () => void;
}

/**
 * Проигрывает историю задания по времени: фоновый процесс берёт задание, когда наступил срок,
 * исполнитель регистрирует, исполняет и шлёт сообщения, оператор закрывает задание. Решения
 * принимает ядро правил через {@link TaskStory}. Возвращает операцию эмулятора, если исполнитель
 * её зарегистрировал.
 */
export function simulateTask(
  story: TaskStory,
  behavior: ExecutorBehavior,
  options: SimulationOptions,
): EmulatorOperation | null {
  const { random } = options;
  const until = options.until.getTime();
  const executor = new ExecutorSide(story, behavior, options);
  const events = executor.events;
  for (const action of options.operator ?? []) {
    events.add(action.at.getTime(), () => operatorStep(story, action));
  }
  for (const checkpoint of options.checkpoints ?? []) {
    events.add(checkpoint.at.getTime(), () => checkpoint.run(executor.current()));
  }
  if (behavior.contradiction !== undefined) {
    const { at, rejection } = behavior.contradiction;
    events.add(at.getTime(), () => executor.deliver(at.getTime(), 3, 'rejection', rejection));
  }

  let inFlight = false;
  let actionsStopped = false;
  let jitterFor = Number.NaN;
  let jitter = 0;
  const dueAt = (): number | null => {
    if (inFlight || actionsStopped) return null;
    const next = story.rules.nextActionAt;
    if (dueAction(story.rules) === null || next === null) return null;
    // Фоновый процесс замечает срок на ближайшем цикле.
    if (next.getTime() !== jitterFor) {
      jitterFor = next.getTime();
      jitter = Math.round(random.between(50, 1_000));
    }
    return jitterFor + jitter;
  };

  for (;;) {
    const action = dueAt();
    const event = events.peek();
    if (action === null && event === undefined) break;
    if (action !== null && (event === undefined || action < event.at)) {
      const exchange =
        dueAction(story.rules) === 'attempt'
          ? executor.attempt(action)
          : executor.statusQuery(action);
      // Обмен, который не успел бы закончиться к концу истории, начнёт фоновый процесс.
      if (exchange.finishAt > until) {
        actionsStopped = true;
        continue;
      }
      inFlight = true;
      exchange.start();
      events.add(exchange.finishAt, () => {
        exchange.finish();
        inFlight = false;
      });
      continue;
    }
    if (event === undefined || event.at > until) break;
    events.pop();
    event.run();
  }
  return executor.operation();
}

function operatorStep(story: TaskStory, { at, operatorId, step }: OperatorAction): void {
  switch (step.kind) {
    case 'close':
      story.close(at, operatorId, step.reason);
      return;
    case 'resume':
      story.resume(at, operatorId);
      return;
    case 'retry_now':
      story.retryNow(at, operatorId);
      return;
    case 'resolve_record':
      story.resolveRecord(at, operatorId, step.record, step.comment);
      return;
    case 'resolve_message':
      story.resolveMessage(at, operatorId, step.comment);
      return;
  }
}

class EventQueue {
  private readonly items: Scheduled[] = [];
  private order = 0;

  add(at: number, run: () => void): void {
    this.items.push({ at, order: this.order++, run });
  }

  peek(): Scheduled | undefined {
    let first: Scheduled | undefined;
    for (const item of this.items) {
      if (
        first === undefined ||
        item.at < first.at ||
        (item.at === first.at && item.order < first.order)
      ) {
        first = item;
      }
    }
    return first;
  }

  pop(): void {
    const first = this.peek();
    if (first !== undefined) this.items.splice(this.items.indexOf(first), 1);
  }
}

/** Обмен, рассчитанный заранее: его конец известен до начала. */
interface PlannedExchange {
  finishAt: number;
  start(): void;
  finish(): void;
}

/** Сторона исполнителя: состояние операции, его ответы и сообщения. */
class ExecutorSide {
  readonly events = new EventQueue();
  private registeredAt: number | null = null;
  private plannedExecution: number | null = null;
  private executedAt: number | null = null;
  private paymentDocument: string | null = null;
  private lastMessageNumber = 0;
  /** Сколько раз операция исполнена сверх первого: повторные попытки без защиты от повторов. */
  private extraExecutions = 0;
  /**
   * Отказ отменён молча: исполнитель вернул операцию в работу или исполнил её, не сообщив.
   * Приложение знает только отказ.
   */
  private rejectionWithdrawn = false;
  /** Исполнитель потерял операцию: на запросы — «такой операции нет». */
  private lost = false;
  private readonly attempts: EmulatorOperation['attempts'] = [];

  constructor(
    private readonly story: TaskStory,
    private readonly behavior: ExecutorBehavior,
    private readonly options: SimulationOptions,
  ) {}

  private get key(): string {
    return this.story.task.operationKey;
  }

  private delay(min: number, max: number): number {
    return Math.round(this.options.random.between(min, max));
  }

  private unavailableAt(at: number): OutageFailure | null {
    const { outage } = this.behavior;
    return outage !== undefined && at >= outage.from.getTime() && at < outage.until.getTime()
      ? outage.failure
      : null;
  }

  /** Сбой связи так, как его видит клиент исполнителя. */
  private failure(
    start: number,
    arrive: number,
    failure: OutageFailure,
  ): { finishAt: number; httpStatus: number | null; detail: string } {
    const { timeoutMs } = this.options;
    switch (failure) {
      case 'refused':
        return {
          finishAt: arrive + this.delay(2, 15),
          httpStatus: null,
          detail: 'Сетевая ошибка: ECONNREFUSED',
        };
      case 'unavailable':
        // Так отвечает эмулятор со сбоем «недоступность» на пульте.
        return {
          finishAt: arrive + this.delay(5, 30),
          httpStatus: 503,
          detail: 'Ответ 503: unavailable — Исполнитель недоступен',
        };
      case 'timeout':
        return { finishAt: start + timeoutMs, httpStatus: null, detail: this.timeoutDetail() };
    }
  }

  attempt(at: number): PlannedExchange {
    const number = this.attemptsStarted + 1;
    const arrive = at + this.delay(5, 40);
    const unavailable = this.unavailableAt(arrive);
    const failure = unavailable === null ? null : this.failure(at, arrive, unavailable);
    const formatError = failure === null && this.behavior.formatErrorOn === number;
    const lost = this.behavior.lostResponseOn === number;
    const finishAt =
      failure?.finishAt ??
      (formatError
        ? arrive + this.delay(5, 20)
        : lost
          ? at + this.options.timeoutMs
          : arrive + this.delay(10, 150));
    let attempt: AttemptInFlight | null = null;
    let view: OperationView | null = null;
    return {
      finishAt,
      start: () => {
        const started = this.story.startAttempt(new Date(at));
        attempt = started;
        this.attemptsStarted += 1;
        // Исполнитель регистрирует операцию, когда попытка дошла, и отвечает после фиксации.
        if (failure === null && !formatError) {
          this.events.add(arrive, () => {
            this.register(arrive, started);
            view = this.view();
          });
        }
      },
      finish: () => {
        if (attempt === null) return;
        const reply = failure
          ? this.failureReply(failure)
          : formatError
            ? {
                outcome: { kind: 'format_error' as const },
                rawInfo: null,
                unparsedBody: null,
                httpStatus: 400,
                detail:
                  'Запрос не разобран: payout.recipient.code: неверный формат кода получателя',
              }
            : lost || view === null
              ? this.failureReply({ httpStatus: null, detail: this.timeoutDetail() })
              : this.responseReply(view, number);
        this.story.finishAttempt(attempt, new Date(finishAt), reply);
      },
    };
  }

  private attemptsStarted = 0;

  private timeoutDetail(): string {
    return `Нет ответа за ${this.options.timeoutMs / 1000} с`;
  }

  private failureReply(failure: { httpStatus: number | null; detail: string }): AttemptReply {
    return {
      outcome: { kind: 'temporary_failure' },
      rawInfo: null,
      unparsedBody: null,
      httpStatus: failure.httpStatus,
      detail: failure.detail,
    };
  }

  /** Ответ исполнителя на дошедшую попытку: состояние операции после регистрации. */
  private responseReply(view: OperationView, number: number): AttemptReply {
    const outcome = view.state === 'rejected' ? 'rejected' : 'receipt';
    if (this.behavior.unparsedResponseOn === number) {
      const body = JSON.stringify({ outcome, operation: view });
      return {
        outcome: { kind: 'unparsed' },
        rawInfo: null,
        unparsedBody: body.slice(0, Math.floor(body.length * 0.6)),
        httpStatus: 200,
        detail: 'Ответ 200 не разобран',
      };
    }
    const info = infoOf(view);
    return {
      outcome: info.kind === 'rejection' ? { kind: 'rejected', info } : { kind: 'receipt', info },
      rawInfo: view,
      unparsedBody: null,
      httpStatus: 200,
      detail: null,
    };
  }

  statusQuery(at: number): PlannedExchange {
    const arrive = at + this.delay(5, 40);
    const unavailable = this.unavailableAt(arrive);
    const failure = unavailable === null ? null : this.failure(at, arrive, unavailable);
    const finishAt = failure?.finishAt ?? arrive + this.delay(5, 60);
    return {
      finishAt,
      start: () => undefined,
      finish: () => {
        let reply: StatusQueryReply;
        if (failure !== null) {
          reply = {
            outcome: { kind: 'temporary_failure' },
            rawInfo: null,
            httpStatus: failure.httpStatus,
            detail: failure.detail,
          };
        } else {
          const view = this.view();
          reply =
            view === null
              ? { outcome: { kind: 'not_found' }, rawInfo: null, httpStatus: 404, detail: null }
              : {
                  outcome: { kind: 'info_received', info: infoOf(view) },
                  rawInfo: view,
                  httpStatus: 200,
                  detail: null,
                };
        }
        this.story.statusQuery(new Date(at), new Date(finishAt), reply);
      },
    };
  }

  private register(at: number, attempt: AttemptInFlight): void {
    const fresh = this.registeredAt === null;
    if (fresh) {
      this.registeredAt = at;
      this.lastMessageNumber = 1;
      const { rejection, executeAfterMs } = this.behavior;
      if (rejection !== undefined) {
        this.send(at, 1, 'rejection', rejection);
        const { executeAfterRejectionMs } = this.behavior;
        if (executeAfterRejectionMs !== undefined) {
          const executeAt = at + executeAfterRejectionMs;
          this.events.add(executeAt, () => this.executeSilently(executeAt));
        }
        const { acceptAfterRejectionMs } = this.behavior;
        if (acceptAfterRejectionMs !== undefined) {
          this.events.add(at + acceptAfterRejectionMs, () => {
            this.rejectionWithdrawn = true;
          });
        }
      } else {
        this.send(at, 1, 'receipt', null);
        if (executeAfterMs !== null) {
          const executeAt = this.behavior.executeAt?.getTime() ?? at + executeAfterMs;
          this.plannedExecution = executeAt;
          this.events.add(executeAt, () => this.execute(executeAt));
        }
      }
      const { loseOperationAfterMs } = this.behavior;
      if (loseOperationAfterMs !== undefined) {
        this.events.add(at + loseOperationAfterMs, () => {
          this.lost = true;
        });
      }
    } else if (this.behavior.noIdempotency === true && this.behavior.rejection === undefined) {
      this.extraExecutions += 1;
    }
    this.attempts.push({
      attemptId: attempt.id,
      attemptNumber: attempt.number,
      expiresAt: attempt.expiresAt.toISOString(),
      receivedAt: new Date(at).toISOString(),
      outcome: !fresh ? 'known_state' : this.behavior.rejection ? 'rejected' : 'registered',
    });
  }

  private execute(at: number): void {
    this.executedAt = at;
    this.paymentDocument = this.options.nextPaymentDocument();
    this.lastMessageNumber = 2;
    this.send(at, 2, 'result', null);
    const { revertExecutionAfterMs } = this.behavior;
    if (revertExecutionAfterMs !== undefined) {
      this.events.add(at + revertExecutionAfterMs, () => {
        this.executedAt = null;
        this.paymentDocument = null;
        this.lastMessageNumber = 1;
        this.plannedExecution = null;
      });
    }
  }

  /** Исполнение отклонённой операции без сообщения приложению. */
  private executeSilently(at: number): void {
    this.executedAt = at;
    this.paymentDocument = this.options.nextPaymentDocument();
    this.lastMessageNumber = 2;
    this.rejectionWithdrawn = true;
  }

  private get executed(): boolean {
    return this.executedAt !== null && this.paymentDocument !== null;
  }

  private executionCount(): number {
    return this.executed ? 1 + this.extraExecutions : 0;
  }

  /** Операция у исполнителя сейчас: как её увидела бы сверка; `null` — её нет. */
  current(): ExecutorState | null {
    const view = this.view();
    return view === null
      ? null
      : { info: infoOf(view), raw: view, executionCount: this.executionCount() };
  }

  /** Исполнитель отправляет сообщение на ближайшем цикле; пока он недоступен, сообщение ждёт. */
  private send(
    at: number,
    number: number,
    kind: ExecutorInfo['kind'],
    rejection: Rejection | null,
  ) {
    let deliverAt = at + this.delay(150, 1_000);
    const { outage, holdMessagesUntil } = this.behavior;
    if (this.unavailableAt(deliverAt) !== null && outage !== undefined) {
      deliverAt = outage.until.getTime() + this.delay(200, 1_500);
    }
    if (holdMessagesUntil !== undefined && deliverAt < holdMessagesUntil.getTime()) {
      deliverAt = holdMessagesUntil.getTime() + this.delay(200, 1_500);
    }
    this.events.add(deliverAt, () => this.deliver(deliverAt, number, kind, rejection));
  }

  /** Сообщение дошло до приложения. */
  deliver(at: number, number: number, kind: ExecutorInfo['kind'], rejection: Rejection | null) {
    const head = { operationKey: this.key, messageNumber: number };
    const body =
      kind === 'receipt'
        ? {
            ...head,
            kind,
            receipt: { registeredAt: new Date(this.registeredAt ?? at).toISOString() },
          }
        : kind === 'result'
          ? {
              ...head,
              kind,
              result: {
                paymentDocumentNumber: this.paymentDocument ?? '',
                executedAt: new Date(this.executedAt ?? at).toISOString(),
              },
            }
          : { ...head, kind, rejection: rejection ?? { code: '', message: '' } };
    const text = JSON.stringify(body);
    if (kind === 'result' && this.behavior.garbledResult === true) {
      this.story.unparsedMessage(new Date(at), text.slice(0, Math.floor(text.length * 0.7)));
      return;
    }
    const info: ExecutorInfo =
      body.kind === 'receipt'
        ? { kind: 'receipt', seq: number }
        : body.kind === 'result'
          ? {
              kind: 'result',
              seq: number,
              paymentDocument: body.result.paymentDocumentNumber,
              executedAt: new Date(body.result.executedAt),
            }
          : {
              kind: 'rejection',
              seq: number,
              reasonCode: body.rejection.code,
              reasonText: body.rejection.message,
            };
    this.story.message(new Date(at), info, text);
  }

  /** Состояние операции по контракту, как его отдаёт исполнитель. */
  private view(): OperationView | null {
    if (this.registeredAt === null || this.lost) return null;
    const rejection = this.rejectionWithdrawn ? undefined : this.behavior.rejection;
    const { executed } = this;
    return {
      operationKey: this.key,
      state: rejection ? 'rejected' : executed ? 'executed' : 'accepted',
      lastMessageNumber: this.lastMessageNumber,
      registeredAt: new Date(this.registeredAt).toISOString(),
      result:
        executed && !rejection
          ? {
              paymentDocumentNumber: this.paymentDocument ?? '',
              executedAt: new Date(this.executedAt ?? 0).toISOString(),
            }
          : null,
      rejection: rejection ?? null,
    };
  }

  /** Операция для импорта в эмулятор: её состояние на конец истории. */
  operation(): EmulatorOperation | null {
    const view = this.view();
    if (view === null) return null;
    const { task } = this.story;
    const common = {
      operationKey: this.key,
      recipient: task.recipient,
      amountKopecks: task.amountKopecks,
      purpose: task.purpose,
      registeredAt: view.registeredAt,
      attempts: this.attempts,
    };
    if (view.rejection !== null) return { ...common, state: 'rejected', rejection: view.rejection };
    const { rejection } = this.behavior;
    const reported = this.rejectionWithdrawn && rejection && { reportedRejection: rejection };
    if (view.result !== null) {
      return {
        ...common,
        state: 'executed',
        result: view.result,
        executionCount: this.executionCount(),
        ...reported,
      };
    }
    return {
      ...common,
      ...reported,
      state: 'accepted',
      executeAt:
        this.plannedExecution === null ? null : new Date(this.plannedExecution).toISOString(),
    };
  }
}

export interface OperationView {
  operationKey: string;
  state: 'accepted' | 'executed' | 'rejected';
  lastMessageNumber: number;
  registeredAt: string;
  result: { paymentDocumentNumber: string; executedAt: string } | null;
  rejection: Rejection | null;
}

function infoOf(view: OperationView): ExecutorInfo {
  const seq = view.lastMessageNumber;
  if (view.rejection !== null) {
    return {
      kind: 'rejection',
      seq,
      reasonCode: view.rejection.code,
      reasonText: view.rejection.message,
    };
  }
  if (view.result !== null) {
    return {
      kind: 'result',
      seq,
      paymentDocument: view.result.paymentDocumentNumber,
      executedAt: new Date(view.result.executedAt),
    };
  }
  return { kind: 'receipt', seq };
}
