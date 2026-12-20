import {
  addSeconds,
  decide,
  type Decision,
  type InitiatorEvent,
  type NewQueueRecord,
  plainEvent,
  type RuleContext,
} from './decision.js';
import {
  INFO_SOURCE_LABELS,
  type ExecutorInfo,
  type InfoKind,
  type InfoSource,
  type TaskRules,
  type Verdict,
} from './model.js';
import { rejectionPhrase } from './phrase.js';

/** Сведения исполнителя вместе с тем, откуда они пришли и что уже получено по заданию. */
export interface InfoEvent {
  info: ExecutorInfo;
  source: InfoSource;
  /**
   * Сведения, уже полученные по заданию из любого источника и с любым вердиктом.
   * По ним распознаётся точный повтор. Достаточно сведений с тем же номером сообщения.
   */
  received: readonly ExecutorInfo[];
}

export interface InfoDecision extends Decision {
  verdict: Verdict;
}

/** Сведения движутся только вперёд: нет сведений → квитанция → результат или отказ. */
const RANK: Record<InfoKind, number> = { none: 0, receipt: 1, result: 2, rejection: 2 };

const isFinal = (kind: InfoKind) => kind === 'result' || kind === 'rejection';

function sameInfo(a: ExecutorInfo, b: ExecutorInfo): boolean {
  if (a.seq !== b.seq) return false;
  if (a.kind === 'result' && b.kind === 'result') return a.paymentDocument === b.paymentDocument;
  if (a.kind === 'rejection' && b.kind === 'rejection') {
    return a.reasonCode === b.reasonCode && a.reasonText === b.reasonText;
  }
  return a.kind === b.kind;
}

/**
 * Вердикт для сведений исполнителя (ADR-0006): одно правило для ответа на попытку, сообщения,
 * запроса состояния и сверки.
 */
export function judgeInfo(
  task: TaskRules,
  info: ExecutorInfo,
  received: readonly ExecutorInfo[],
): Verdict {
  if (received.some((r) => sameInfo(r, info))) return 'duplicate';
  if (isFinal(info.kind) && isFinal(task.infoKind)) {
    const sameOutcome =
      info.kind === task.infoKind &&
      (info.kind !== 'result' || info.paymentDocument === task.paymentDocument);
    return sameOutcome ? 'duplicate' : 'contradiction';
  }
  if (info.seq <= task.infoSeq || RANK[info.kind] <= RANK[task.infoKind]) return 'stale';
  return 'applied';
}

function describeTaskOutcome(task: TaskRules): string {
  return task.infoKind === 'result'
    ? `результат ${task.paymentDocument}`
    : rejectionPhrase('отказ', task.rejectionText);
}

function describeInfo(info: ExecutorInfo): string {
  switch (info.kind) {
    case 'receipt':
      return 'квитанция';
    case 'result':
      return `результат ${info.paymentDocument}`;
    case 'rejection':
      return rejectionPhrase('отказ', info.reasonText);
  }
}

const AFTER_CLOSE = ' — уже после закрытия оператором';

function initiatorEvent(info: ExecutorInfo, closed: boolean): InitiatorEvent {
  switch (info.kind) {
    case 'receipt':
      return plainEvent(
        'receipt',
        closed
          ? 'Исполнитель принял задание уже после закрытия. Результата пока нет'
          : 'Исполнитель принял задание',
      );
    case 'result': {
      // Как в тексте статуса: время исполнения — моментом, интерфейс покажет его в поясе браузера.
      const paid = `Выплата произведена: платёжный документ ${info.paymentDocument}`;
      const suffix = closed ? AFTER_CLOSE : '';
      return {
        kind: 'result',
        text: [`${paid}, исполнено `, { at: info.executedAt }, ...(suffix ? [suffix] : [])],
        summary: paid + suffix,
      };
    }
    case 'rejection':
      return plainEvent(
        'rejection',
        rejectionPhrase('Исполнитель отказал', info.reasonText) + (closed ? AFTER_CLOSE : ''),
      );
  }
}

/** Риск, с которого начинается сводка записи очереди или расхождения, и факт после него. */
export const summaryOf = (risk: string, fact: string) => `${risk} · ${fact}`;

export const DOUBLE_PAYMENT = 'Возможна двойная выплата';

/**
 * Сводка противоречия. Задание сохранило первый итог, поэтому риск — в том, что значит
 * второй: два документа — две выплаты; отказ после результата — выплаты могло не быть;
 * результат после отказа — инициатор создаст исправленное задание, и выплата пройдёт дважды.
 */
function contradictionSummary(task: TaskRules, info: ExecutorInfo): string {
  switch (info.kind) {
    case 'rejection':
      return summaryOf('Выплата могла не пройти', rejectionPhrase('отказ', info.reasonText));
    case 'result':
      return summaryOf(
        DOUBLE_PAYMENT,
        task.infoKind === 'result'
          ? `документы ${task.paymentDocument} и ${info.paymentDocument}`
          : `документ ${info.paymentDocument} после отказа`,
      );
    case 'receipt':
      // Квитанция не итог: противоречием она не бывает.
      return summaryOf(DOUBLE_PAYMENT, 'квитанция');
  }
}

/**
 * Что сообщил исполнитель после закрытия: факт для сводки и продолжение описания.
 * Риск у всех трёх один — двойная выплата.
 */
function afterCloseFact(info: ExecutorInfo): { fact: string; what: string } {
  switch (info.kind) {
    case 'receipt':
      return {
        fact: 'квитанция',
        what: 'принял задание: выплата ещё может пройти. Если её уже провели другим путём, она пройдёт дважды',
      };
    case 'result':
      return {
        fact: `документ ${info.paymentDocument}`,
        what: `провёл выплату (${info.paymentDocument}). Если её уже провели другим путём, выплата прошла дважды`,
      };
    case 'rejection':
      // После отказа инициатор создаст исправленное задание (ADR-0011).
      return {
        fact: 'отказ после закрытия',
        what: `${rejectionPhrase('отказал', info.reasonText)}. Инициатор создаст исправленное задание: если выплату уже провели другим путём, она пройдёт дважды`,
      };
  }
}

/** Закрывая задание, оператор мог знать, что выплату провели другим путём (ADR-0016). */
function afterCloseRecord(task: TaskRules, info: ExecutorInfo, source: InfoSource): NewQueueRecord {
  const { fact, what } = afterCloseFact(info);
  return {
    kind: 'after_close',
    summary: summaryOf(DOUBLE_PAYMENT, fact),
    description: `Задание закрыто оператором («${task.closeReason}»), а исполнитель после этого ${what} (${INFO_SOURCE_LABELS[source]})`,
  };
}

/**
 * Применяет сведения исполнителя по правилам ADR-0006 и ADR-0016.
 * - Применённые сведения двигают задание вперёд и останавливают попытки. После квитанции первый
 *   запрос состояния — через заданное время, после итога действий больше нет.
 * - Новые сведения по закрытому заданию создают запись «Сведения после закрытия».
 * - Противоречие сохраняет первый итог и создаёт запись «Противоречивые сведения»,
 *   кроме сверки: она покажет расхождение сама.
 * - Повтор и устаревшие сведения задание не меняют.
 */
export function applyInfo(task: TaskRules, event: InfoEvent, ctx: RuleContext): InfoDecision {
  const { info, source } = event;
  const verdict = judgeInfo(task, info, event.received);

  if (verdict === 'contradiction') {
    const queueRecords: NewQueueRecord[] =
      source === 'reconciliation'
        ? []
        : [
            {
              kind: 'contradiction',
              summary: contradictionSummary(task, info),
              description: `Итог уже был: ${describeTaskOutcome(task)}. Исполнитель сообщил другой: ${describeInfo(info)} (${INFO_SOURCE_LABELS[source]}). Задание сохранило первый итог`,
            },
          ];
    return { verdict, ...decide(task, task, ctx.now, { queueRecords }) };
  }
  if (verdict !== 'applied') {
    return { verdict, ...decide(task, task, ctx.now) };
  }

  const { now, thresholds } = ctx;
  const firstQuery = thresholds.firstStatusQueryAfterSeconds;
  const next: TaskRules = {
    ...task,
    infoKind: info.kind,
    infoSeq: info.seq,
    infoSource: source,
    receiptAt: info.kind === 'receipt' ? now : task.receiptAt,
    paymentDocument: info.kind === 'result' ? info.paymentDocument : task.paymentDocument,
    executedAt: info.kind === 'result' ? info.executedAt : task.executedAt,
    rejectionCode: info.kind === 'rejection' ? info.reasonCode : task.rejectionCode,
    rejectionText: info.kind === 'rejection' ? info.reasonText : task.rejectionText,
    // Исполнитель ответил: попыток больше не будет.
    formatStopped: false,
    failingSince: null,
    retryPauseSeconds: null,
    pendingManualAttempt: null,
    nextActionAt: info.kind === 'receipt' ? addSeconds(now, firstQuery) : null,
    statusQueryIntervalSeconds: info.kind === 'receipt' ? firstQuery : null,
  };

  return {
    verdict,
    ...decide(task, next, now, {
      queueRecords: task.closed ? [afterCloseRecord(task, info, source)] : [],
      initiatorEvents: [initiatorEvent(info, task.closed)],
    }),
  };
}
