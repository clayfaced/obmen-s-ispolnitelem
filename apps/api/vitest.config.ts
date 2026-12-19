import swc from 'unplugin-swc';
import { defaultServerConditions } from 'vite';
import { configDefaults, defineConfig } from 'vitest/config';

// NestJS в Vitest работает через SWC: он выдаёт метаданные декораторов,
// на которых держится внедрение зависимостей (ADR-0022).
export default defineConfig({
  plugins: [swc.vite()],
  // Пакет контрактов берётся из исходников, без отдельной сборки.
  ssr: { resolve: { conditions: ['@obmen/source', ...defaultServerConditions] } },
  test: {
    name: 'api',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Ядро правил проверяет отдельный проект `rules` (vitest.rules.config.ts), без Docker.
    exclude: [...configDefaults.exclude, 'test/rules/**'],
    environment: 'node',
    globalSetup: ['test/support/postgres.global-setup.ts'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});
