import type { ExecutorInfo, RuleThresholds, TextMoment } from '../../src/rules/index.js';

/** Начало часов в проверках: 12:00 UTC. */
export const T0 = new Date('2026-12-19T12:00:00Z');

/** Момент через `minutes` минут после 12:00. */
export function at(minutes: number): Date {
  return new Date(T0.getTime() + minutes * 60_000);
}

/** «ЧЧ:ММ» по UTC — для проверки текстов с моментами времени. */
export function hhmm(date: Date): string {
  return date.toISOString().slice(11, 16);
}

/** Момент текста так, как интерфейс покажет его в тот же день: «в 12:03», «с 12:03». */
export function moment(part: TextMoment): string {
  return 'at' in part ? `в ${hhmm(part.at)}` : `с ${hhmm(part.since)}`;
}

/**
 * Пороги в минутах, как в логическом прототипе (рабочий профиль ADR-0016).
 * Срок действия попытки и запас взяты короткими, как в демо-профиле: иначе ответ
 * «такой операции нет» стал бы окончательным только через сутки.
 */
export const THRESHOLDS: RuleThresholds = {
  retryPauseMinSeconds: 60,
  retryPauseMaxSeconds: 16 * 60,
  slowDeliveryAfterSeconds: 15 * 60,
  firstStatusQueryAfterSeconds: 10 * 60,
  noResultAfterSeconds: 30 * 60,
  statusQueryIntervalMaxSeconds: 60 * 60,
  attemptTtlSeconds: 3 * 60,
  attemptTtlMarginSeconds: 60,
};

export const receipt = (seq = 1): ExecutorInfo => ({ kind: 'receipt', seq });

export const result = (seq = 2, paymentDocument = 'ПП-0001', executedAt = at(5)): ExecutorInfo => ({
  kind: 'result',
  seq,
  paymentDocument,
  executedAt,
});

export const rejection = (
  seq = 1,
  reasonText = 'получатель заблокирован',
  reasonCode = 'recipient_blocked',
): ExecutorInfo => ({ kind: 'rejection', seq, reasonCode, reasonText });
