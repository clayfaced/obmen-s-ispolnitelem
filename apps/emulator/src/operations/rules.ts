/** Правила исполнителя, которые действуют сейчас (таблица `settings`). */
export interface ExecutorRules {
  executionDelaySeconds: number;
  amountLimitKopecks: number;
  blockedRecipientCodes: string[];
}

export type RejectionCode = 'recipient_blocked' | 'amount_over_limit';

export interface Rejection {
  code: RejectionCode;
  message: string;
}

const RUBLES = new Intl.NumberFormat('ru-RU', { style: 'currency', currency: 'RUB' });

/**
 * Правила содержания: заблокированный получатель или сумма выше лимита — отказ (ADR-0010).
 * Отказы по содержанию работают всегда, как настоящее поведение исполнителя.
 */
export function checkPayout(
  payout: { recipientCode: string; amountKopecks: number },
  rules: ExecutorRules,
): Rejection | null {
  if (rules.blockedRecipientCodes.includes(payout.recipientCode)) {
    return { code: 'recipient_blocked', message: 'Получатель заблокирован исполнителем' };
  }
  if (payout.amountKopecks > rules.amountLimitKopecks) {
    return {
      code: 'amount_over_limit',
      message: `Сумма выше лимита исполнителя: ${RUBLES.format(rules.amountLimitKopecks / 100)}`,
    };
  }
  return null;
}
