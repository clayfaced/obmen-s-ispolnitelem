import type { QueueReason, TaskStatus, TechState, VERDICTS } from '@obmen/contracts';
import type {
  QueueReason as RulesQueueReason,
  Status,
  TechState as RulesTechState,
  Verdict,
} from '../rules/index.js';
import type {
  InfoVerdict as DbVerdict,
  TaskStatus as DbTaskStatus,
  TechState as DbTechState,
} from './schema.generated.js';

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
  SameValues<Verdict, DbVerdict>,
  SameValues<Verdict, (typeof VERDICTS)[number]>,
] = [true, true, true, true, true, true, true];
void sameEnums;
