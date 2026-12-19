import { Controller, Get } from '@nestjs/common';
import type { DemoAccountsResponse } from '@obmen/contracts';
import { Public } from './access.js';
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from './demo-accounts.js';

/**
 * Список демо-учётных записей для страницы входа. Подключается только в демо-профиле
 * (`AuthModule.forRoot`): в рабочем профиле маршрута нет, ответ — `404`.
 */
@Controller('auth/demo-accounts')
@Public()
export class DemoAccountsController {
  @Get()
  list(): DemoAccountsResponse {
    return { password: DEMO_PASSWORD, accounts: DEMO_ACCOUNTS };
  }
}
