import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// NestJS в Vitest работает через SWC: он выдаёт метаданные декораторов,
// на которых держится внедрение зависимостей (ADR-0022).
export default defineConfig({
  plugins: [swc.vite()],
  test: {
    name: 'emulator',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['test/support/postgres.global-setup.ts'],
    // Сроки с запасом на медленную машину: проверки ждут условий (test/support/wait.ts).
    // Зелёный прогон эти сроки не удлиняют.
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
