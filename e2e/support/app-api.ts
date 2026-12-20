import { randomUUID } from 'node:crypto';
import type {
  CreateTaskRequest,
  InitiatorTaskCard,
  OperatorTaskCard,
  Recipient,
  RecipientList,
  ReconciliationRun,
  StartReconciliationRequest,
  UnparsedMessage,
  UnparsedMessageList,
} from '@obmen/contracts';
import { type APIRequestContext, type APIResponse, expect } from '@playwright/test';
import { type DemoAccount, DEMO_PASSWORD } from './accounts.js';

/**
 * API приложения от имени демо-пользователя: так сценарий готовит свои данные (задания, ключ
 * операции для сбоя), не проходя для этого интерфейс. Проверяет сценарий всё равно интерфейс.
 */
export class AppApi {
  private constructor(
    private readonly request: APIRequestContext,
    readonly account: DemoAccount,
  ) {}

  /** Вход по логину и паролю: cookie сессии остаётся в этом контексте запросов. */
  static async signIn(request: APIRequestContext, account: DemoAccount): Promise<AppApi> {
    const response = await request.post('/api/auth/login', {
      data: { login: account.login, password: DEMO_PASSWORD },
    });
    await expectOk(response, `вход ${account.login}`);
    return new AppApi(request, account);
  }

  async recipients(): Promise<Recipient[]> {
    const { items } = await this.json<RecipientList>(await this.request.get('/api/recipients'));
    return items;
  }

  /**
   * Задание инициатора. Ключ отправки — новый, отметка «Это отдельное задание» стоит всегда:
   * сценарий сам выбирает сумму и получателя, и параллельные сценарии не должны упираться
   * в «похожее задание».
   */
  async createTask(
    task: Omit<CreateTaskRequest, 'submissionKey' | 'separateTask'>,
  ): Promise<InitiatorTaskCard> {
    const response = await this.request.post('/api/initiator/tasks', {
      data: {
        submissionKey: randomUUID(),
        separateTask: true,
        replacesNumber: null,
        ...task,
      },
    });
    return this.json<InitiatorTaskCard>(response, 'создание задания');
  }

  async initiatorTask(number: number): Promise<InitiatorTaskCard> {
    return this.json(await this.request.get(`/api/initiator/tasks/${number}`));
  }

  async operatorTask(number: number): Promise<OperatorTaskCard> {
    return this.json(await this.request.get(`/api/operator/tasks/${number}`));
  }

  /** Неразобранные сообщения по заданию — разобранные тоже, новые первыми. */
  async unparsedMessagesOf(taskNumber: number): Promise<UnparsedMessage[]> {
    const { items } = await this.json<UnparsedMessageList>(
      await this.request.get('/api/operator/unparsed-messages?state=all&size=100'),
    );
    return items.filter((message) => message.taskNumber === taskNumber);
  }

  /** «Отметить разобранным» неразобранное сообщение с комментарием. */
  async resolveUnparsedMessage(id: string, comment: string): Promise<void> {
    await this.json(
      await this.request.post(`/api/operator/unparsed-messages/${id}/resolve`, {
        data: { comment },
      }),
      'отметить разобранным',
    );
  }

  /** Сверка за период: выполняется прямо в запросе, ответ — запуск с несовпадениями. */
  async reconcile(period: StartReconciliationRequest): Promise<ReconciliationRun> {
    return this.json(
      await this.request.post('/api/operator/reconciliations', { data: period }),
      'запуск сверки',
    );
  }

  private async json<T>(response: APIResponse, what = response.url()): Promise<T> {
    await expectOk(response, what);
    return (await response.json()) as T;
  }
}

async function expectOk(response: APIResponse, what: string): Promise<void> {
  if (response.ok()) return;
  // Тело ответа — в сообщении: по нему видно, что сказало API (`code`, `message`).
  expect(response.ok(), `${what}: ${response.status()} ${await response.text()}`).toBe(true);
}
