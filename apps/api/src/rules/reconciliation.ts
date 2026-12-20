import { decide, type Decision, type RuleContext } from './decision.js';
import { applyInfo, DOUBLE_PAYMENT, type InfoDecision, judgeInfo, summaryOf } from './info.js';
import { type ExecutorInfo, STATUS_LABELS, type TaskRules } from './model.js';
import { statusOf } from './status.js';
import { rejectionPhrase } from './phrase.js';

/**
 * Категории сверки (спецификация, «Сверка»; ADR-0009, ADR-0016). Порядок — порядок итогов
 * запуска; значения годятся для enum PostgreSQL.
 */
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

/** Категории, которые сверка не исправляет: их разбирает оператор. */
export const DISCREPANCY_CATEGORIES = [
  'done_mismatch',
  'rejected_executed',
  'rejected_accepted',
  'receipt_missing',
  'unknown_operation',
  'executed_twice',
] as const satisfies readonly ReconciliationCategory[];
export type DiscrepancyCategory = (typeof DISCREPANCY_CATEGORIES)[number];

/**
 * Критические расхождения: выплата прошла дважды или пройдёт, если инициатор создал исправленное
 * задание. «Отклонено», а у исполнителя принято (`rejected_accepted`) — не критическое: выплаты
 * ещё не было, сводка только предупреждает о двойной выплате (ADR-0009).
 */
export const CRITICAL_DISCREPANCY_CATEGORIES = [
  'rejected_executed',
  'executed_twice',
] as const satisfies readonly DiscrepancyCategory[];
export type CriticalDiscrepancyCategory = (typeof CRITICAL_DISCREPANCY_CATEGORIES)[number];

/** Операция исполнителя, как её видит сверка: состояние сведениями и счётчик исполнений. */
export interface ExecutorOperation {
  info: ExecutorInfo;
  executionCount: number;
}

/**
 * Несовпадение, найденное сверкой: применённые сведения или расхождение. Критичность — признак,
 * а не слово в сводке: интерфейс отмечает её сам, как у записей очереди.
 */
export interface ReconciliationItem {
  category: Exclude<ReconciliationCategory, 'match'>;
  /** Критическое расхождение: возможна двойная выплата. */
  critical: boolean;
  /**
   * Отпечаток содержания расхождения: категория и факты обеих сторон, без времени и номеров
   * сообщений. Повторная сверка находит по нему запись очереди с тем же содержанием: уже
   * разобранную она заново не поднимает (ADR-0009). У применённых сведений — `null`: записи
   * очереди у них нет.
   */
  fingerprint: string | null;
  /** Суть одной строкой, с риска — как у записи очереди. */
  summary: string;
  description: string;
}

export interface TaskReconciliation {
  /** Решение ядра, если сведения исполнителя применены; иначе `null` — задание не меняется. */
  decision: InfoDecision | null;
  /** Несовпадения по заданию; пусто — совпадает. */
  items: ReconciliationItem[];
}

/**
 * Расхождение. Отпечаток — категория и факты сторон (`ours`, `theirs`): одно и то же
 * расхождение при повторной сверке даёт тот же отпечаток, изменившееся — другой.
 */
function discrepancy(
  category: DiscrepancyCategory,
  facts: { ours?: string; theirs: string },
  summary: string,
  description: string,
): ReconciliationItem {
  const critical = (CRITICAL_DISCREPANCY_CATEGORIES as readonly string[]).includes(category);
  const sides = facts.ours === undefined ? [] : [`ours=${facts.ours}`];
  const fingerprint = [category, ...sides, `theirs=${facts.theirs}`].join('|');
  return { category, critical, fingerprint, summary, description };
}

/** Что известно у исполнителя: принята, исполнена с документом, отклонена с кодом или нет операции. */
function theirFact(info: ExecutorInfo | null): string {
  if (info === null) return 'none';
  switch (info.kind) {
    case 'receipt':
      return 'receipt';
    case 'result':
      return `result:${info.paymentDocument}`;
    case 'rejection':
      return `rejection:${info.reasonCode}`;
  }
}

/** Что известно у нас: последние применённые сведения. */
function ourFact(task: TaskRules): string {
  switch (task.infoKind) {
    case 'none':
    case 'receipt':
      return task.infoKind;
    case 'result':
      return `result:${task.paymentDocument}`;
    case 'rejection':
      return `rejection:${task.rejectionCode}`;
  }
}

/**
 * Расхождение, которое оператор уже отметил разобранным, а его содержание (отпечаток)
 * не изменилось: повторная сверка только считает его — записи очереди нет (спецификация,
 * «Сверка»). Критичности нет: решение по нему уже принято.
 */
export function alreadyResolved(item: ReconciliationItem): ReconciliationItem {
  return { ...item, category: 'already_resolved', critical: false };
}

/** «2 раза», «5 раз», «22 раза». */
function times(count: number): string {
  const lastTwo = count % 100;
  const last = count % 10;
  const few = last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14);
  return `${count} ${few ? 'раза' : 'раз'}`;
}

/** Исполнитель исполнил операцию больше одного раза: выплата прошла дважды (ADR-0010). */
function executedTwice(operation: ExecutorOperation): ReconciliationItem[] {
  if (operation.executionCount <= 1) return [];
  const { info } = operation;
  const lastDocument = info.kind === 'result' ? `. Последний документ ${info.paymentDocument}` : '';
  return [
    discrepancy(
      'executed_twice',
      { theirs: `executed×${operation.executionCount}` },
      summaryOf('Двойная выплата', `исполнено ${times(operation.executionCount)}`),
      `Исполнитель исполнил операцию ${times(operation.executionCount)}: выплата прошла больше одного раза${lastDocument}`,
    ),
  ];
}

/** Что сверка применила и чем это кончилось для задания. */
function appliedItem(
  before: TaskRules,
  decision: InfoDecision,
  info: ExecutorInfo,
): ReconciliationItem {
  const status = `задание «${STATUS_LABELS[statusOf(decision.task)]}»`;
  const afterClose = before.closed
    ? '. Задание было закрыто: запись «Сведения после закрытия» в очереди'
    : '';
  const [fact, description] =
    info.kind === 'result'
      ? [
          `документ ${info.paymentDocument}`,
          `Исполнитель исполнил операцию (документ ${info.paymentDocument}), а у нас результата не было. Результат применён`,
        ]
      : info.kind === 'rejection'
        ? [
            rejectionPhrase('отказ', info.reasonText),
            `${rejectionPhrase('Исполнитель отказал', info.reasonText)}, а у нас отказа не было. Отказ применён`,
          ]
        : [
            'квитанция',
            'Исполнитель принял операцию, а у нас квитанции не было. Квитанция применена',
          ];
  return {
    category: 'applied',
    critical: false,
    fingerprint: null,
    summary: summaryOf('Получено сверкой', fact),
    description: `${description}: ${status}${afterClose}`,
  };
}

/** У нас «Выполнено», а у исполнителя операции нет, она не исполнена или итог другой. */
function doneMismatch(task: TaskRules, operation: ExecutorOperation | null): ReconciliationItem {
  const ours = `У нас «Выполнено» (документ ${task.paymentDocument})`;
  const info = operation?.info;
  const facts = { ours: ourFact(task), theirs: theirFact(info ?? null) };
  if (info === undefined) {
    return discrepancy(
      'done_mismatch',
      facts,
      summaryOf('Выплата под сомнением', 'у исполнителя операции нет'),
      `${ours}, а у исполнителя такой операции нет`,
    );
  }
  switch (info.kind) {
    case 'receipt':
      return discrepancy(
        'done_mismatch',
        facts,
        summaryOf('Выплата под сомнением', 'у исполнителя не исполнена'),
        `${ours}, а у исполнителя операция принята и не исполнена`,
      );
    case 'rejection':
      return discrepancy(
        'done_mismatch',
        facts,
        summaryOf('Выплата под сомнением', rejectionPhrase('у исполнителя отказ', info.reasonText)),
        `${ours}, а ${rejectionPhrase('исполнитель отказал', info.reasonText)}`,
      );
    case 'result':
      return discrepancy(
        'done_mismatch',
        facts,
        summaryOf(
          'Итог под сомнением',
          `документы ${task.paymentDocument} и ${info.paymentDocument}`,
        ),
        `${ours}, а у исполнителя — документ ${info.paymentDocument}`,
      );
  }
}

/**
 * У нас «Отклонено», а у исполнителя операция принята и не исполнена: выплаты ещё не было, но
 * исполнитель может исполнить операцию позже, а инициатор мог создать исправленное задание
 * (ADR-0011). Не критическое, сводка — с предупреждения о двойной выплате (ADR-0009).
 */
function rejectedAccepted(task: TaskRules, info: ExecutorInfo): ReconciliationItem {
  return discrepancy(
    'rejected_accepted',
    { ours: ourFact(task), theirs: theirFact(info) },
    summaryOf(DOUBLE_PAYMENT, 'у исполнителя принято, не исполнено'),
    `У нас «Отклонено» (${rejectionPhrase('отказ', task.rejectionText)}), а у исполнителя операция принята и не исполнена. Исполнитель может исполнить её позже, а инициатор мог создать исправленное задание: тогда выплата пройдёт дважды`,
  );
}

/**
 * Сверка одного задания с операцией исполнителя по ключу операции (`null` — операции у
 * исполнителя нет). Сведения, которые не противоречат нашим, применяются по общим правилам
 * с источником «сверка» (`applyInfo`): закрытое задание получает «Сведения после закрытия».
 * Несовпадающий итог не применяется и записи «Противоречивые сведения» не создаёт — это
 * расхождение. Задание «Передаётся» или «Закрыто без подтверждения» без квитанции, которого
 * у исполнителя нет, совпадает; «Отклонено» без операции у исполнителя — тоже: исполнять нечего.
 */
export function reconcileTask(
  task: TaskRules,
  operation: ExecutorOperation | null,
  received: readonly ExecutorInfo[],
  ctx: RuleContext,
): TaskReconciliation {
  if (operation === null) {
    if (task.infoKind === 'receipt') {
      return {
        decision: null,
        items: [
          discrepancy(
            'receipt_missing',
            { ours: ourFact(task), theirs: theirFact(null) },
            summaryOf('Выплаты не будет', 'у исполнителя операции нет'),
            'Исполнитель присылал квитанцию, но такой операции у него нет: результата не будет',
          ),
        ],
      };
    }
    if (task.infoKind === 'result') return { decision: null, items: [doneMismatch(task, null)] };
    return { decision: null, items: [] };
  }

  const { info } = operation;
  const twice = executedTwice(operation);
  const verdict = judgeInfo(task, info, received);
  if (verdict === 'applied') {
    const decision = applyInfo(task, { info, source: 'reconciliation', received }, ctx);
    return { decision, items: [appliedItem(task, decision, info), ...twice] };
  }
  if (verdict === 'contradiction') {
    const item =
      task.infoKind === 'rejection' && info.kind === 'result'
        ? discrepancy(
            'rejected_executed',
            { ours: ourFact(task), theirs: theirFact(info) },
            summaryOf(DOUBLE_PAYMENT, `исполнено, документ ${info.paymentDocument}`),
            `У нас «Отклонено» (${rejectionPhrase('отказ', task.rejectionText)}), а исполнитель операцию исполнил (документ ${info.paymentDocument}). Инициатор мог создать исправленное задание: выплата пройдёт дважды`,
          )
        : doneMismatch(task, operation);
    return { decision: null, items: [item, ...twice] };
  }
  if (task.infoKind === 'result' && info.kind !== 'result') {
    return { decision: null, items: [doneMismatch(task, operation), ...twice] };
  }
  if (task.infoKind === 'rejection' && info.kind === 'receipt') {
    return { decision: null, items: [rejectedAccepted(task, info), ...twice] };
  }
  return { decision: null, items: twice };
}

/**
 * Решение по заданию, если сверка поставила в очередь новые записи расхождений: применённые
 * сведения (если были) и смена версии карточки — записи очереди меняют её (ADR-0016). Записи
 * вставляет модуль: открытую запись с тем же отпечатком он не повторяет.
 */
export function discrepanciesQueued(
  task: TaskRules,
  applied: Decision | null,
  now: Date,
): Decision {
  return decide(task, applied?.task ?? task, now, {
    queueRecords: applied?.queueRecords,
    initiatorEvents: applied?.initiatorEvents,
    queueRecordsChanged: true,
  });
}

/** Операция исполнителя, ключа которой нет ни у одного нашего задания. */
export function reconcileOperation(operation: ExecutorOperation): ReconciliationItem[] {
  const { info } = operation;
  const lead = 'У исполнителя есть операция, которой нет ни у одного нашего задания';
  const facts = { theirs: theirFact(info) };
  const item =
    info.kind === 'result'
      ? discrepancy(
          'unknown_operation',
          facts,
          summaryOf('Выплата без задания', `документ ${info.paymentDocument}`),
          `${lead}: исполнена, документ ${info.paymentDocument}`,
        )
      : info.kind === 'rejection'
        ? discrepancy(
            'unknown_operation',
            facts,
            summaryOf('Операции нет у нас', 'отклонена исполнителем'),
            `${lead}: отклонена (${rejectionPhrase('отказ', info.reasonText)})`,
          )
        : discrepancy(
            'unknown_operation',
            facts,
            summaryOf('Операции нет у нас', 'принята исполнителем'),
            `${lead}: принята и ещё может быть исполнена`,
          );
  return [item, ...executedTwice(operation)];
}
