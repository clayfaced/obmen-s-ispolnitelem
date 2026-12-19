import { defineConfig, devices } from '@playwright/test';
import { APP_URL } from './support/stand.js';

/**
 * Сквозные проверки интерфейса (уровень 5, ADR-0022) поверх запущенного `docker compose up`
 * в демо-профиле. Стенд сам не поднимается: адреса — в `support/stand.ts`.
 */
export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  forbidOnly: true,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: './playwright-report', open: 'never' }]],
  expect: { timeout: 10_000 },
  use: {
    baseURL: APP_URL,
    locale: 'ru-RU',
    actionTimeout: 15_000,
    navigationTimeout: 15_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
