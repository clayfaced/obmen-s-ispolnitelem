import type { InitiatorTaskCard } from '@obmen/contracts';
import { expect, test } from '@playwright/test';
import type { AppApi } from './app-api.js';
import type { EmulatorConsole, OperationFault } from './emulator-console.js';
import { acceptedAmountKopecks, acceptedRecipient, uniquePurpose } from './payouts.js';

/**
 * Кто готовит задание сценария: инициатор его создаёт, оператор узнаёт ключ операции, пульт
 * эмулятора знает правила исполнителя и включает сбои.
 */
export interface ScenarioParties {
  initiator: AppApi;
  operator: AppApi;
  emulator: EmulatorConsole;
}

/** Сбой для операции задания: ключ операции подставляет {@link enableBeforeExecution}. */
export type TaskFault = Omit<OperationFault, 'operationKey'>;

/** Задание, которое исполнитель примет: получатель не заблокирован, сумма ниже лимита. */
export async function acceptedTask(
  initiator: AppApi,
  emulator: EmulatorConsole,
  scenario: string,
): Promise<InitiatorTaskCard> {
  const rules = await emulator.rules();
  return initiator.createTask({
    recipientId: acceptedRecipient(await initiator.recipients(), rules).id,
    amountKopecks: acceptedAmountKopecks(rules),
    purpose: uniquePurpose(scenario),
  });
}

/**
 * Сбой для операции, пока исполнитель её не исполнил (задержка исполнения на пульте — 10 с
 * в демо-профиле). Если исполнил раньше, сбой опоздал: сценарий падает с пояснением.
 */
export async function enableBeforeExecution(
  emulator: EmulatorConsole,
  operationKey: string,
  fault: TaskFault,
): Promise<void> {
  await emulator.enableFault({ ...fault, operationKey });
  const operation = await emulator.operation(operationKey);
  expect(
    operation?.state,
    'исполнитель исполнил операцию раньше, чем включился сбой: стенд перегружен',
  ).not.toBe('executed');
}

/**
 * Задание инициатора и сбой эмулятора для его операции. Ключ операции знает карточка
 * оператора; сбой включается сразу после создания.
 */
export async function taskWithFault(
  { initiator, operator, emulator }: ScenarioParties,
  scenario: string,
  fault: TaskFault,
): Promise<InitiatorTaskCard> {
  return test.step(`задание со сбоем «${fault.kind}» на пульте`, async () => {
    const task = await acceptedTask(initiator, emulator, scenario);
    const { operationKey } = await operator.operatorTask(task.number);
    await enableBeforeExecution(emulator, operationKey, fault);
    return task;
  });
}
