import { type BrowserContext, type Page, test as base } from '@playwright/test';
import type { DemoAccount } from './accounts.js';
import { AppApi } from './app-api.js';
import { EmulatorConsole } from './emulator-console.js';
import { APP_URL } from './stand.js';
import { signIn } from './ui.js';

interface Fixtures {
  /** Пульт эмулятора. Сбои, включённые сценарием, выключаются после него. */
  emulator: EmulatorConsole;
  /** API приложения от имени демо-пользователя: подготовка данных сценария. */
  apiAs: (account: DemoAccount) => Promise<AppApi>;
  /**
   * Ещё один пользователь в своём контексте браузера (свои cookie), уже вошедший. Для сценариев,
   * где действуют двое: инициатор и оператор, два оператора.
   */
  pageAs: (account: DemoAccount) => Promise<Page>;
}

/**
 * `test` сквозных проверок: встроенные фикстуры Playwright и три свои. Каждая убирает за собой —
 * сценарии не зависят от порядка запуска и от соседей.
 */
export const test = base.extend<Fixtures>({
  emulator: async ({ request }, use) => {
    const emulator = new EmulatorConsole(request);
    await use(emulator);
    await emulator.disableOwnFaults();
  },

  apiAs: async ({ playwright }, use) => {
    const contexts: Awaited<ReturnType<typeof playwright.request.newContext>>[] = [];
    await use(async (account) => {
      const request = await playwright.request.newContext({ baseURL: APP_URL });
      contexts.push(request);
      return AppApi.signIn(request, account);
    });
    await Promise.all(contexts.map((request) => request.dispose()));
  },

  pageAs: async ({ browser }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (account) => {
      // Параметры контекста (адрес, язык, сроки) — из `use` конфигурации, как у `page`.
      const context = await browser.newContext();
      contexts.push(context);
      const page = await context.newPage();
      await signIn(page, account);
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

export { expect } from '@playwright/test';
