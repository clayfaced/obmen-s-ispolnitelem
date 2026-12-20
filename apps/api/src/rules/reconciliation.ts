import type { RuleContext } from './decision.js';
import { applyInfo, DOUBLE_PAYMENT, type InfoDecision, judgeInfo, summaryOf } from './info.js';
import { type ExecutorInfo, STATUS_LABELS, type TaskRules } from './model.js';
import { statusOf } from './status.js';

/**
 * Категории сверки (спецификация, «Сверка»; ADR-0009, ADR-0016). Порядок — порядок итогов
 * запуска; значения годятся для enum PostgreSQL.
 */
export const RECONCILIATION_CATEGORIES = [
  'match',
  'applied',
  'done_mismatch',
  'rejected_executed',
  'receipt_missing',
  'unknown_operation',
  'executed_twice',
] as const;
export type ReconciliationCategory = (typeof RECONCILIATION_CATEGORIES)[number];

export const RECONCILIATION_CATEGORY_LABELS: Record<ReconciliationCategory, string> = {
  match: 'Совпадает',
  applied: 'Применено автоматически',
  done_mismatch: '«Выполнено» не подтверждается',
  rejected_executed: '«Отклонено», а исполнитель исполнил',
  receipt_missing: 'Квитанция есть, операции нет',
  unknown_operation: 'Операции нет у нас',
  executed_twice: 'Исполнено больше одного раза',
};

/** Категории, которые сверка не исправляет: их разбирает оператор. */
export const DISCREPANCY_CATEGORIES = [
  'done_mismatch',
  'rejected_executed',
  'receipt_missing',
  'unknown_operation',
  'executed_twice',
] as const satisfies readonly ReconciliationCategory[];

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

function discrepancy(
  category: ReconciliationItem['category'],
  summary: string,
  description: string,
): ReconciliationItem {
  const critical = category === 'rejected_executed' || category === 'executed_twice';
  return { category, critical, summary, description };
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
            `отказ: ${info.reasonText}`,
            `Исполнитель отказал (${info.reasonText}), а у нас отказа не было. Отказ применён`,
          ]
        : [
            'квитанция',
            'Исполнитель принял операцию, а у нас квитанции не было. Квитанция применена',
          ];
  return {
    category: 'applied',
    critical: false,
    summary: summaryOf('Получено сверкой', fact),
    description: `${description}: ${status}${afterClose}`,
  };
}

/** У нас «Выполнено», а у исполнителя операции нет, она не исполнена или итог другой. */
function doneMismatch(task: TaskRules, operation: ExecutorOperation | null): ReconciliationItem {
  const ours = `У нас «Выполнено» (документ ${task.paymentDocument})`;
  const info = operation?.info;
  if (info === undefined) {
    return discrepancy(
      'done_mismatch',
      summaryOf('Выплата под сомнением', 'у исполнителя операции нет'),
      `${ours}, а у исполнителя такой операции нет`,
    );
  }
  switch (info.kind) {
    case 'receipt':
      return discrepancy(
        'done_mismatch',
        summaryOf('Выплата под сомнением', 'у исполнителя не исполнена'),
        `${ours}, а у исполнителя операция принята и не исполнена`,
      );
    case 'rejection':
      return discrepancy(
        'done_mismatch',
        summaryOf('Выплата под сомнением', `у исполнителя отказ: ${info.reasonText}`),
        `${ours}, а исполнитель отказал: ${info.reasonText}`,
      );
    case 'result':
      return discrepancy(
        'done_mismatch',
        summaryOf(
          'Итог под сомнением',
          `документы ${task.paymentDocument} и ${info.paymentDocument}`,
        ),
        `${ours}, а у исполнителя — документ ${info.paymentDocument}`,
      );
  }
}

/**
 * Сверка одного задания с операцией исполнителя по ключу операции (`null` — операции у
 * исполнителя нет). Сведения, которые не противоречат нашим, применяются по общим правилам
 * с источником «сверка» (`applyInfo`): закрытое задание получает «Сведения после закрытия».
 * Несовпадающий итог не применяется и записи «Противоречивые сведения» не создаёт — это
 * расхождение. Задание «Передаётся» или «Закрыто без подтверждения» без квитанции, которого
 * у исполнителя нет, совпадает.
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
            summaryOf(DOUBLE_PAYMENT, `исполнено, документ ${info.paymentDocument}`),
            `У нас «Отклонено» (${task.rejectionText}), а исполнитель операцию исполнил (документ ${info.paymentDocument}). Инициатор мог создать исправленное задание: выплата пройдёт дважды`,
          )
        : doneMismatch(task, operation);
    return { decision: null, items: [item, ...twice] };
  }
  if (task.infoKind === 'result' && info.kind !== 'result') {
    return { decision: null, items: [doneMismatch(task, operation), ...twice] };
  }
  return { decision: null, items: twice };
}

/** Операция исполнителя, ключа которой нет ни у одного нашего задания. */
export function reconcileOperation(operation: ExecutorOperation): ReconciliationItem[] {
  const { info } = operation;
  const lead = 'У исполнителя есть операция, которой нет ни у одного нашего задания';
  const item =
    info.kind === 'result'
      ? discrepancy(
          'unknown_operation',
          summaryOf('Выплата без задания', `документ ${info.paymentDocument}`),
          `${lead}: исполнена, документ ${info.paymentDocument}`,
        )
      : info.kind === 'rejection'
        ? discrepancy(
            'unknown_operation',
            summaryOf('Операции нет у нас', 'отклонена исполнителем'),
            `${lead}: отклонена (${info.reasonText})`,
          )
        : discrepancy(
            'unknown_operation',
            summaryOf('Операции нет у нас', 'принята исполнителем'),
            `${lead}: принята и ещё может быть исполнена`,
          );
  return [item, ...executedTwice(operation)];
}
