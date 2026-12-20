import type { QueueReason, TaskStatus, TechState } from '@obmen/contracts';
import type {
  QueueReason as RulesQueueReason,
  Status,
  TechState as RulesTechState,
} from '../rules/index.js';
import type { TaskStatus as DbTaskStatus, TechState as DbTechState } from './schema.generated.js';

/**
 * Перечисления ядра, БД и контрактов — одни и те же значения: модули пишут значения ядра в БД
 * и отдают их в API без перевода. Если они разойдутся, здесь будет ошибка компиляции.
 */
type SameValues<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const sameEnums: [
  SameValues<Status, DbTaskStatus>,
  SameValues<Status, TaskStatus>,
  SameValues<RulesTechState, DbTechState>,
  SameValues<RulesTechState, TechState>,
  SameValues<RulesQueueReason, QueueReason>,
] = [true, true, true, true, true];
void sameEnums;
