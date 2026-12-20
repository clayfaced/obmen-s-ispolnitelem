import { randomInt } from 'node:crypto';
import type { Recipient } from '@obmen/contracts';
import type { ExecutorRules } from './emulator-console.js';

/**
 * Данные выплат для сценариев. Каждый вызов даёт свои сумму и назначение: сценарии идут
 * параллельно и повторяются на одном стенде, не упираясь в «похожее задание» (тот же получатель
 * и сумма за 10 минут) и находя свою операцию на пульте по назначению.
 */

/** Получатель, которого исполнитель не блокирует; случайный — сценарии не делят одного. */
export function acceptedRecipient(recipients: Recipient[], rules: ExecutorRules): Recipient {
  const accepted = recipients.filter(({ code }) => !rules.blockedRecipientCodes.includes(code));
  const recipient = accepted[randomInt(accepted.length)];
  if (recipient === undefined) throw new Error('В справочнике нет незаблокированных получателей');
  return recipient;
}

/** Сумма, которую исполнитель примет: от 1 000,00 до 91 000,00 ₽, ниже его лимита. */
export function acceptedAmountKopecks(rules: ExecutorRules): number {
  const amount = 1_000_00 + randomInt(9_000_000);
  if (amount >= rules.amountLimitKopecks) {
    throw new Error(`Лимит исполнителя ${rules.amountLimitKopecks} коп. ниже сумм сценариев`);
  }
  return amount;
}

/** Сумма выше лимита исполнителя: он откажет по правилу «сумма выше лимита». */
export function overLimitAmountKopecks(rules: ExecutorRules): number {
  return rules.amountLimitKopecks + 1 + randomInt(1_000_000);
}

/** Сумма так, как её вводит человек: «1234,56». */
export function amountText(kopecks: number): string {
  return `${Math.trunc(kopecks / 100)},${String(kopecks % 100).padStart(2, '0')}`;
}

/** Назначение, по которому сценарий узнаёт свою операцию на пульте эмулятора. */
export function uniquePurpose(scenario: string): string {
  return `Сквозная проверка: ${scenario} ${new Date().toISOString()} ${randomInt(1_000_000)}`;
}
